/* napsig.c -- a sleep a signal ends: EINTR, what was left of it, and a next sleep that has its own length. */
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

static volatile int hits;
static void ring(int sig) { hits += sig == SIGALRM; }
static void in(int ms) { struct itimerval t = { { 0, 0 }, { 0, ms * 1000 } }; setitimer(ITIMER_REAL, &t, 0); }
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }

int main(void)
{
    struct timespec five = { 5, 0 }, tick = { 0, 20000000 }, left = { 77, 77 };
    struct sigaction a = { 0 };
    double t;
    int r;

    a.sa_handler = ring; sigaction(SIGALRM, &a, 0);
    in(50); r = nanosleep(&five, &left);
    printf("nanosleep %d %d hits %d left %ld %d\n", r, r && errno == EINTR, hits, (long)left.tv_sec, left.tv_nsec > 500000000);
    t = now(); r = nanosleep(&tick, 0); t = now() - t;
    printf("the next one %d %s\n", r, t < 0.019 ? "short" : t < 2 ? "its own" : "long");
    left.tv_sec = 77; in(50); r = clock_nanosleep(CLOCK_MONOTONIC, 0, &five, &left);
    printf("clock_nanosleep %d hits %d left %ld\n", r == EINTR, hits, (long)left.tv_sec);
    clock_gettime(CLOCK_MONOTONIC, &five); five.tv_sec += 5; left.tv_sec = 77;
    in(50); r = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &five, &left);
    printf("to a time %d hits %d left %ld\n", r == EINTR, hits, (long)left.tv_sec);
    in(900); { struct itimerval was; getitimer(ITIMER_REAL, &was); printf("timer %ld %d", (long)was.it_value.tv_sec, was.it_value.tv_usec > 500000);
      struct itimerval off = { { 0, 0 }, { 0, 0 } }; setitimer(ITIMER_REAL, &off, &was); printf(" %ld %d\n", (long)was.it_value.tv_sec, was.it_value.tv_usec > 500000); }
    alarm(20); printf("alarm had %u\n", alarm(0));
    in(50); while (hits < 4) ; printf("a loop: hits %d\n", hits);
    return 0;
}
