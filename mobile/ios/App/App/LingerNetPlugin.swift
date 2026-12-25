import AuthenticationServices
import Capacitor
import Foundation
import Network

/// Plain TCP connections for the phone's own SSH client. SSH encrypts everything that passes through here.
@objc(LingerNetPlugin)
public class LingerNetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LingerNetPlugin"
    public let jsName = "LingerNet"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "canNotify", returnType: CAPPluginReturnPromise)
    ]

    private final class Conn {
        let socket: NWConnection
        var unread = 0 // blocks on their way to the page
        var waiting = false
        var done = false
        init(_ socket: NWConnection) { self.socket = socket }
    }

    private let queue = DispatchQueue(label: "linger-net") // everything below runs here
    private var conns: [Int: Conn] = [:]
    private var next = 1

    @objc func connect(_ call: CAPPluginCall) {
        guard let host = call.getString("host"), !host.isEmpty, let number = call.getInt("port"), (1...65535).contains(number), let port = NWEndpoint.Port(rawValue: UInt16(number)) else {
            call.reject("Enter a valid address")
            return
        }
        queue.async {
            guard self.conns.count < 8 else { call.reject("Close a session first"); return }
            let tcp = NWProtocolTCP.Options()
            tcp.noDelay = true
            tcp.enableKeepalive = true
            tcp.connectionTimeout = 15
            let socket = NWConnection(host: NWEndpoint.Host(host), port: port, using: NWParameters(tls: nil, tcp: tcp))
            let conn = Conn(socket)
            let id = self.next
            self.next += 1
            var answered = false
            let fail = {
                if answered { return }
                answered = true
                socket.cancel()
                call.reject("Could not connect. Check the address and port, that the server is on, and that Linger may use the local network in Settings.")
            }
            socket.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if answered { return }
                    answered = true
                    self.conns[id] = conn
                    call.resolve(["id": id])
                case .failed, .cancelled:
                    if answered { self.end(id) } else { fail() }
                default:
                    break
                }
            }
            socket.start(queue: self.queue)
            // While the "local network" question is on screen the connection waits, so allow more time than the TCP timeout.
            self.queue.asyncAfter(deadline: .now() + 30) { fail() }
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        let id = call.getInt("id") ?? 0
        queue.async {
            guard let conn = self.conns[id] else { call.reject("closed"); return }
            call.resolve()
            self.read(id, conn)
        }
    }

    private func read(_ id: Int, _ conn: Conn) {
        if conn.done { return }
        if conn.unread >= 16 { conn.waiting = true; return }
        conn.socket.receive(minimumIncompleteLength: 1, maximumLength: 32768) { data, _, complete, error in
            if let data = data, !data.isEmpty {
                conn.unread += 1
                self.notifyListeners("data", data: ["id": id, "data": data.base64EncodedString()])
            }
            if complete || error != nil { self.end(id) } else { self.read(id, conn) }
        }
    }

    private func end(_ id: Int) {
        guard let conn = conns.removeValue(forKey: id), !conn.done else { return }
        conn.done = true
        conn.socket.cancel()
        notifyListeners("close", data: ["id": id])
    }

    @objc func ack(_ call: CAPPluginCall) {
        let id = call.getInt("id") ?? 0
        queue.async {
            if let conn = self.conns[id] {
                conn.unread = max(0, conn.unread - 1)
                if conn.waiting { conn.waiting = false; self.read(id, conn) }
            }
            call.resolve()
        }
    }

    @objc func write(_ call: CAPPluginCall) {
        let id = call.getInt("id") ?? 0
        guard let text = call.getString("data"), text.count <= 1 << 20, let data = Data(base64Encoded: text) else { call.reject("closed"); return }
        queue.async {
            guard let conn = self.conns[id] else { call.reject("closed"); return }
            conn.socket.send(content: data, completion: .contentProcessed { error in
                if error != nil { call.reject("closed") } else { call.resolve() }
            })
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        let id = call.getInt("id") ?? 0
        queue.async { self.end(id); call.resolve() }
    }

    private var signInSession: ASWebAuthenticationSession?

    /// Opens the website's sign-in page in Safari's own sheet, where passkeys work, and returns the address it ends on.
    @objc func signIn(_ call: CAPPluginCall) {
        guard let url = URL(string: call.getString("url") ?? ""), url.scheme == "https", let scheme = call.getString("scheme") else {
            call.reject("The Linger address must start with https://")
            return
        }
        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { back, _ in
                self.signInSession = nil
                if let back = back { call.resolve(["url": back.absoluteString]) } else { call.reject("The sign-in was cancelled") }
            }
            session.presentationContextProvider = self
            self.signInSession = session
            session.start() // when it cannot start, the closure above is called with an error
        }
    }

    /// Without Apple's push permission in the signed app, registering fails with an error and nothing else happens.
    @objc func canNotify(_ call: CAPPluginCall) { call.resolve(["ready": true]) }
}

extension LingerNetPlugin: ASWebAuthenticationPresentationContextProviding {
    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { bridge?.viewController?.view.window ?? ASPresentationAnchor() }
}

/// Capacitor's screen, plus the plugin above.
class LingerViewController: CAPBridgeViewController {
    override func capacitorDidLoad() { bridge?.registerPluginInstance(LingerNetPlugin()) }
}
