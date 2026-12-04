// goroutines: many of them over several threads -- channels, a mutex, atomics, a WaitGroup, select.
package main

import (
	"fmt"
	"runtime"
	"sync"
	"sync/atomic"
)

func fib(n int) int {
	if n < 2 {
		return n
	}
	return fib(n-1) + fib(n-2)
}

func main() {
	prev := runtime.GOMAXPROCS(4)
	fmt.Println("GOMAXPROCS was set:", prev >= 1)

	// 100 goroutines, each a sum, results through a channel.
	res := make(chan int, 100)
	for i := 0; i < 100; i++ {
		go func(i int) {
			s := 0
			for j := 0; j <= i*100; j++ {
				s += j
			}
			res <- s
		}(i)
	}
	total := 0
	for i := 0; i < 100; i++ {
		total += <-res
	}
	fmt.Println("sum of sums", total)

	// A mutex and an atomic counter, 8 goroutines x 1000 increments.
	var mu sync.Mutex
	var wg sync.WaitGroup
	var n int
	var a atomic.Int64
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 1000; i++ {
				mu.Lock()
				n++
				mu.Unlock()
				a.Add(2)
				if i%100 == 0 {
					runtime.Gosched()
				}
			}
		}()
	}
	wg.Wait()
	fmt.Println("mutex", n, "atomic", a.Load())

	// A pipeline: generate -> square -> sum, unbuffered.
	gen := make(chan int)
	sq := make(chan int)
	go func() {
		for i := 1; i <= 50; i++ {
			gen <- i
		}
		close(gen)
	}()
	go func() {
		for v := range gen {
			sq <- v * v
		}
		close(sq)
	}()
	s := 0
	for v := range sq {
		s += v
	}
	fmt.Println("pipeline", s)

	// select over two channels, fan-in, then a quit.
	c1, c2, quit := make(chan string), make(chan string), make(chan bool)
	go func() {
		for i := 0; i < 3; i++ {
			c1 <- "one"
		}
	}()
	go func() {
		for i := 0; i < 3; i++ {
			c2 <- "two"
		}
	}()
	counts := map[string]int{}
	go func() {
		for i := 0; i < 6; i++ {
			select {
			case m := <-c1:
				counts[m]++
			case m := <-c2:
				counts[m]++
			}
		}
		quit <- true
	}()
	<-quit
	fmt.Println("select", counts["one"], counts["two"])

	// CPU-bound work in parallel goroutines.
	out := make([]int, 6)
	var wg2 sync.WaitGroup
	for i := range out {
		wg2.Add(1)
		go func(i int) { defer wg2.Done(); out[i] = fib(15 + i) }(i)
	}
	wg2.Wait()
	fmt.Println("fib", out)

	// sync.Once, sync.Cond.
	var once sync.Once
	for i := 0; i < 3; i++ {
		once.Do(func() { fmt.Println("once") })
	}
	cond := sync.NewCond(&mu)
	ready := 0
	for i := 0; i < 4; i++ {
		go func() { mu.Lock(); ready++; cond.Broadcast(); mu.Unlock() }()
	}
	mu.Lock()
	for ready < 4 {
		cond.Wait()
	}
	mu.Unlock()
	fmt.Println("cond", ready)
}
