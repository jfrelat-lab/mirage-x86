// http: a net/http server on the loopback and a client in the same program asking it; a raw TCP exchange.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"sort"
	"strings"
)

func main() {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fmt.Println("listen:", err)
		return
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/hello", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Mirage", "yes")
		fmt.Fprintf(w, "hello %s via %s\n", r.URL.Query().Get("name"), r.Method)
	})
	mux.HandleFunc("/echo", func(w http.ResponseWriter, r *http.Request) {
		var v map[string]int
		json.NewDecoder(r.Body).Decode(&v)
		keys := []string{}
		sum := 0
		for k, n := range v {
			keys = append(keys, k)
			sum += n
		}
		sort.Strings(keys)
		json.NewEncoder(w).Encode(map[string]any{"keys": keys, "sum": sum})
	})
	srv := &http.Server{Handler: mux}
	go srv.Serve(ln)
	base := "http://" + ln.Addr().String()

	resp, err := http.Get(base + "/hello?name=gopher")
	if err != nil {
		fmt.Println("get:", err)
		return
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	fmt.Printf("%d %q %s", resp.StatusCode, resp.Header.Get("X-Mirage"), body)

	resp, err = http.Post(base+"/echo", "application/json", strings.NewReader(`{"b":2,"a":1,"c":39}`))
	if err != nil {
		fmt.Println("post:", err)
		return
	}
	body, _ = io.ReadAll(resp.Body)
	resp.Body.Close()
	fmt.Printf("%d %s", resp.StatusCode, body)

	for i := 0; i < 5; i++ {
		resp, err := http.Get(fmt.Sprintf("%s/hello?name=%d", base, i))
		if err != nil {
			fmt.Println("get:", err)
			return
		}
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		fmt.Print(string(b))
	}

	resp, err = http.Get(base + "/missing")
	if err != nil {
		fmt.Println("get:", err)
		return
	}
	fmt.Println(resp.Status)
	resp.Body.Close()

	// A raw TCP exchange beside it.
	l2, _ := net.Listen("tcp", "127.0.0.1:0")
	go func() {
		c, _ := l2.Accept()
		buf := make([]byte, 64)
		n, _ := c.Read(buf)
		c.Write([]byte(strings.ToUpper(string(buf[:n]))))
		c.Close()
	}()
	c, err := net.Dial("tcp", l2.Addr().String())
	if err != nil {
		fmt.Println("dial:", err)
		return
	}
	c.Write([]byte("raw tcp"))
	b, _ := io.ReadAll(c)
	c.Close()
	fmt.Println(string(b))
	srv.Close()
	fmt.Println("server closed")
}
