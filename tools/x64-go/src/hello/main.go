// hello: fmt, the arguments, the environment, an exit status.
package main

import (
	"fmt"
	"os"
	"runtime"
)

func main() {
	fmt.Println("hello from Go")
	fmt.Printf("args %q\n", os.Args[1:])
	fmt.Printf("HOME=%s MIRAGE_TEST=%s\n", os.Getenv("HOME"), os.Getenv("MIRAGE_TEST"))
	fmt.Println(runtime.GOOS, runtime.GOARCH)
	wd, err := os.Getwd()
	fmt.Println("wd", wd, err)
	os.Exit(3)
}
