// signals: preemption (a goroutine spinning without calls, GOMAXPROCS 1, needs SIGURG), os/signal,
// a nil dereference, a division by zero and other faults turned into panics.
package main

import (
	"fmt"
	"os"
	"os/signal"
	"runtime"
	"syscall"
	"time"
)

var sink int

//go:noinline
func spin(stop *int32) {
	x := 0
	for *stop == 0 {
		x++
	}
	sink = x
}

func nilDeref() (err any) {
	defer func() { err = recover() }()
	var p *int
	sink = *p
	return nil
}

func divide(a, b int) (err any) {
	defer func() { err = recover() }()
	sink = a / b
	return nil
}

func main() {
	runtime.GOMAXPROCS(1)
	var stop int32
	done := make(chan bool)
	go func() { spin(&stop); done <- true }()
	time.Sleep(30 * time.Millisecond) // the spinner has the only P: main runs again only if it is preempted
	stop = 1
	<-done
	fmt.Println("preempted the spinner")

	c := make(chan os.Signal, 1)
	signal.Notify(c, syscall.SIGUSR1, syscall.SIGHUP)
	syscall.Kill(os.Getpid(), syscall.SIGUSR1)
	fmt.Println("got", <-c)
	syscall.Kill(syscall.Getpid(), syscall.SIGHUP)
	fmt.Println("got", <-c)
	signal.Stop(c)

	signal.Ignore(syscall.SIGUSR2)
	syscall.Kill(os.Getpid(), syscall.SIGUSR2)
	fmt.Println("ignored SIGUSR2")

	fmt.Println("nil:", nilDeref())
	fmt.Println("divide:", divide(7, len(os.Args)-1))

	for i := 0; i < 3; i++ {
		fmt.Println("again nil:", nilDeref() != nil)
	}

	func() {
		defer func() { fmt.Println("recovered:", recover()) }()
		var m map[string]int
		m["x"] = 1
	}()
	func() {
		defer func() { fmt.Println("recovered:", recover()) }()
		a := []int{1, 2, 3}
		i := len(os.Args) + 5
		sink = a[i]
	}()
}
