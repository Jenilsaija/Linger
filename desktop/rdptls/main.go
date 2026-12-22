// rdptls opens the encrypted connection to a Windows PC for the desktop app.
//
// Why it exists: the certificate Windows makes for Remote Desktop allows only "key encipherment". Electron's TLS library therefore refuses
// it with every key exchange that current versions of Windows still accept. Go's TLS library, like Node's, does not.
//
// Usage: rdptls HOST PORT. The parent process talks to it over stdin and stdout; each frame starts with its length in 4 bytes (big endian):
//
//	parent sends   the first RDP packet
//	we answer      the PC's reply, then the PC's certificate
//	after that     plain bytes in both directions, encrypted on the network
//
// The certificate is NOT judged here. The parent compares it with the one it remembers before it sends anything else.
package main

import (
	"crypto/tls"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"time"
)

const limit = 64 * 1024

func readFrame(r io.Reader) ([]byte, error) {
	var h [4]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		return nil, err
	}
	n := binary.BigEndian.Uint32(h[:])
	if n == 0 || n > limit {
		return nil, errors.New("bad frame")
	}
	b := make([]byte, n)
	_, err := io.ReadFull(r, b)
	return b, err
}

func writeFrame(w io.Writer, b []byte) error {
	_, err := w.Write(append(binary.BigEndian.AppendUint32(nil, uint32(len(b))), b...))
	return err
}

func run(host, port string) error {
	first, err := readFrame(os.Stdin)
	if err != nil {
		return err
	}
	c, err := net.DialTimeout("tcp", net.JoinHostPort(host, port), 15*time.Second)
	if err != nil {
		return err
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(15 * time.Second))
	if _, err = c.Write(first); err != nil {
		return err
	}
	// One TPKT packet: 03 00 and the length in 16 bits. Reading exactly that much leaves the TLS bytes alone.
	reply := make([]byte, 4)
	if _, err = io.ReadFull(c, reply); err != nil {
		return err
	}
	n := int(binary.BigEndian.Uint16(reply[2:]))
	if reply[0] != 3 || n < 7 || n > 512 {
		return errors.New("not an RDP server")
	}
	reply = append(reply, make([]byte, n-4)...)
	if _, err = io.ReadFull(c, reply[4:]); err != nil {
		return err
	}
	// Windows PCs use certificates they made themselves, so there is no authority to ask: the parent pins the certificate instead.
	// Not TLS 1.3: current Windows then drops the connection during sign-in (see rdcleanpath.mjs).
	t := tls.Client(c, &tls.Config{InsecureSkipVerify: true, MinVersion: tls.VersionTLS12, MaxVersion: tls.VersionTLS12})
	if err = t.Handshake(); err != nil {
		return err
	}
	c.SetDeadline(time.Time{})
	if err = writeFrame(os.Stdout, reply); err != nil {
		return err
	}
	if err = writeFrame(os.Stdout, t.ConnectionState().PeerCertificates[0].Raw); err != nil {
		return err
	}
	done := make(chan error, 2)
	go func() { _, err := io.Copy(t, os.Stdin); done <- err }() // ends when the app closes the session, or is gone
	go func() { _, err := io.Copy(os.Stdout, t); done <- err }()
	return <-done
}

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: rdptls HOST PORT")
		os.Exit(2)
	}
	if err := run(os.Args[1], os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
