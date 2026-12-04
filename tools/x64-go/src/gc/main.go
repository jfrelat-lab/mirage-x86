// gc: the garbage collector at work -- many collections, a heap that grows and shrinks, memory given back
// to the system and taken again (debug.FreeOSMemory: the scavenger's madvise), goroutines allocating at once.
package main

import (
	"fmt"
	"runtime"
	"runtime/debug"
	"strings"
	"sync"
)

type node struct {
	left, right *node
	val         int
	pad         []byte
}

func tree(d int) *node {
	if d == 0 {
		return &node{val: 1, pad: make([]byte, 24)}
	}
	return &node{left: tree(d - 1), right: tree(d - 1), val: d}
}

func (n *node) sum() int {
	if n == nil {
		return 0
	}
	return n.val + n.left.sum() + n.right.sum()
}

func main() {
	keep := tree(12)
	total := 0
	for i := 0; i < 20; i++ {
		t := tree(9 + i%3)
		total += t.sum()
		if i%5 == 4 {
			debug.FreeOSMemory()
		}
	}
	fmt.Println("trees", total, keep.sum())

	// Big objects, freed and given back, then the same memory again: it must read as zeros.
	for r := 0; r < 3; r++ {
		big := make([][]byte, 32)
		zero := true
		for i := range big {
			big[i] = make([]byte, 256<<10)
			for _, b := range big[i][:4096] {
				zero = zero && b == 0
			}
			big[i][i] = byte(i + r)
		}
		s := 0
		for i := range big {
			s += int(big[i][i])
		}
		big = nil
		debug.FreeOSMemory()
		fmt.Println("round", r, s, zero)
	}

	// Many goroutines allocating at once.
	var wg sync.WaitGroup
	res := make([]int, 8)
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func(g int) {
			defer wg.Done()
			m := map[string][]int{}
			for i := 0; i < 4000; i++ {
				k := strings.Repeat("x", i%17) + fmt.Sprint(i%300)
				m[k] = append(m[k], i)
			}
			n := 0
			for _, v := range m {
				n += len(v)
			}
			res[g] = n + len(m)
		}(g)
	}
	wg.Wait()
	fmt.Println("goroutines", res)

	pool := sync.Pool{New: func() any { return make([]byte, 1024) }}
	for i := 0; i < 1000; i++ {
		b := pool.Get().([]byte)
		b[0] = byte(i)
		pool.Put(b)
	}
	for i := 0; i < 5; i++ {
		runtime.GC()
	}
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	fmt.Println("gc ran:", ms.NumGC >= 10, "freed:", ms.Frees > 100000)
}
