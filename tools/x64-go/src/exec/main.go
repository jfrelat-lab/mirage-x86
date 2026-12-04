// exec: os/exec -- itself run again as a child, its output through a pipe, its stdin, its exit status,
// its environment; a program that does not exist; os.Pipe.
package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
)

func child(args []string) {
	switch args[0] {
	case "echo":
		fmt.Println("child says", strings.Join(args[1:], " "), "MODE="+os.Getenv("MODE"))
	case "upper":
		b, _ := io.ReadAll(os.Stdin)
		fmt.Print(strings.ToUpper(string(b)))
	case "fail":
		fmt.Fprintln(os.Stderr, "to stderr")
		os.Exit(7)
	case "lines":
		for i := 1; i <= 3; i++ {
			fmt.Println("line", i)
		}
	}
	os.Exit(0)
}

func main() {
	if len(os.Args) > 2 && os.Args[1] == "child" {
		child(os.Args[2:])
	}
	self := os.Args[0]

	cmd := exec.Command(self, "child", "echo", "a", "b")
	cmd.Env = append(os.Environ(), "MODE=test")
	out, err := cmd.Output()
	fmt.Printf("output %q err %v\n", out, err)

	cmd = exec.Command(self, "child", "upper")
	cmd.Stdin = strings.NewReader("through stdin\n")
	out, err = cmd.CombinedOutput()
	fmt.Printf("upper %q err %v\n", out, err)

	cmd = exec.Command(self, "child", "fail")
	var se strings.Builder
	cmd.Stderr = &se
	err = cmd.Run()
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		fmt.Println("exit code", ee.ExitCode(), "stderr", strings.TrimSpace(se.String()))
	}

	cmd = exec.Command(self, "child", "lines")
	pipe, _ := cmd.StdoutPipe()
	cmd.Start()
	sc := bufio.NewScanner(pipe)
	for sc.Scan() {
		fmt.Println("read:", sc.Text())
	}
	fmt.Println("wait:", cmd.Wait(), cmd.ProcessState.ExitCode())

	_, err = exec.Command("/no/such/program").Output()
	fmt.Println("missing:", err)
	_, err = exec.LookPath("nosuchprogram")
	fmt.Println("lookpath:", err)

	r, w, _ := os.Pipe()
	go func() { w.Write([]byte("over os.Pipe")); w.Close() }()
	b, _ := io.ReadAll(r)
	fmt.Println(string(b))
}
