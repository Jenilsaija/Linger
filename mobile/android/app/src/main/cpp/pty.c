// Opens Android's own shell on a pseudo-terminal. It runs inside the app's sandbox, with the app's (few) permissions.
#include <jni.h>
#include <errno.h>
#include <pty.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <unistd.h>

JNIEXPORT jintArray JNICALL Java_app_linger_terminal_LocalShellPlugin_spawn(JNIEnv *env, jclass cls, jstring jhome, jint cols, jint rows) {
    (void) cls;
    const char *h = (*env)->GetStringUTFChars(env, jhome, NULL);
    if (!h) return NULL;
    char *home = strdup(h);
    (*env)->ReleaseStringUTFChars(env, jhome, h);
    if (!home) return NULL;
    size_t n = strlen(home) + 6;
    char *homevar = malloc(n);
    if (!homevar) { free(home); return NULL; }
    strcpy(homevar, "HOME=");
    strcat(homevar, home);
    // Everything the child needs is prepared before fork: only async-signal-safe calls are allowed after it.
    char *args[] = { "sh", "-i", NULL };
    char *envp[] = { homevar, "TERM=xterm-256color", "LANG=C.UTF-8", "PATH=/system/bin:/system/xbin:/vendor/bin", NULL };
    long maxfd = sysconf(_SC_OPEN_MAX);
    if (maxfd < 0 || maxfd > 4096) maxfd = 4096;
    struct winsize ws = { .ws_row = (unsigned short) rows, .ws_col = (unsigned short) cols };
    int fd = -1;
    pid_t pid = forkpty(&fd, NULL, NULL, &ws);
    if (pid == 0) {
        for (int i = 3; i < maxfd; i++) close(i);
        sigset_t none;
        sigemptyset(&none);
        sigprocmask(SIG_SETMASK, &none, NULL);
        signal(SIGPIPE, SIG_DFL);
        if (chdir(home) != 0) { /* start in / instead */ }
        execve("/system/bin/sh", args, envp);
        _exit(127);
    }
    free(home);
    free(homevar);
    if (pid < 0) return NULL;
    jint out[2] = { fd, pid };
    jintArray r = (*env)->NewIntArray(env, 2);
    if (r) (*env)->SetIntArrayRegion(env, r, 0, 2, out);
    return r;
}

JNIEXPORT void JNICALL Java_app_linger_terminal_LocalShellPlugin_winsize(JNIEnv *env, jclass cls, jint fd, jint cols, jint rows) {
    (void) env; (void) cls;
    struct winsize ws = { .ws_row = (unsigned short) rows, .ws_col = (unsigned short) cols };
    ioctl(fd, TIOCSWINSZ, &ws);
}

JNIEXPORT jint JNICALL Java_app_linger_terminal_LocalShellPlugin_waitFor(JNIEnv *env, jclass cls, jint pid) {
    (void) env; (void) cls;
    int st = 0;
    while (waitpid(pid, &st, 0) < 0) if (errno != EINTR) return -1;
    return WIFEXITED(st) ? WEXITSTATUS(st) : 128 + WTERMSIG(st);
}
