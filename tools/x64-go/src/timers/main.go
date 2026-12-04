// timers: Sleep, After, a Ticker, AfterFunc, a context's deadline, a timer stopped and reset.
package main

import (
	"context"
	"fmt"
	"time"
)

func main() {
	t0 := time.Now()
	time.Sleep(20 * time.Millisecond)
	d := time.Since(t0)
	fmt.Println("slept at least 20ms:", d >= 20*time.Millisecond, "and less than 2s:", d < 2*time.Second)

	select {
	case <-time.After(10 * time.Millisecond):
		fmt.Println("after fired")
	case <-time.After(time.Second):
		fmt.Println("wrong timer")
	}

	tk := time.NewTicker(5 * time.Millisecond)
	n := 0
	for range tk.C {
		n++
		if n == 5 {
			break
		}
	}
	tk.Stop()
	fmt.Println("ticks", n)

	done := make(chan string)
	time.AfterFunc(15*time.Millisecond, func() { done <- "afterfunc" })
	fmt.Println(<-done)

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	select {
	case <-ctx.Done():
		fmt.Println("context:", ctx.Err())
	case <-time.After(5 * time.Second):
		fmt.Println("context never ended")
	}

	tm := time.NewTimer(time.Hour)
	fmt.Println("stopped:", tm.Stop())
	tm.Reset(time.Millisecond)
	<-tm.C
	fmt.Println("reset fired")

	// Goroutines sleeping different amounts wake in order.
	order := make(chan int, 4)
	for _, ms := range []int{40, 10, 30, 20} {
		go func(ms int) { time.Sleep(time.Duration(ms) * time.Millisecond); order <- ms }(ms)
	}
	for i := 0; i < 4; i++ {
		fmt.Print(<-order, " ")
	}
	fmt.Println()

	u := time.Unix(1700000000, 0).UTC()
	fmt.Println(u.Format(time.RFC3339), u.Weekday(), u.YearDay())
	fmt.Println(time.Duration(1234567890).String())
}
