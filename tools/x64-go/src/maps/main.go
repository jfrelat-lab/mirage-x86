// maps: maps and the standard library -- sort, strings, strconv, math, big numbers, hashes, JSON, regexp, reflect.
package main

import (
	"bytes"
	"crypto/md5"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"
)

type Point struct {
	X, Y int
	Name string `json:"name,omitempty"`
	Tags []string
}

func main() {
	m := map[string]int{}
	for i := 0; i < 10000; i++ {
		m["k"+strconv.Itoa(i%1234)] += i
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	fmt.Println(len(m), keys[:5], m["k0"], m["k1233"])
	delete(m, "k0")
	_, ok := m["k0"]
	fmt.Println("deleted:", !ok, len(m))
	fmt.Println(map[int]string{3: "c", 1: "a", 2: "b"})

	im := map[[2]int]float64{}
	for i := 0; i < 100; i++ {
		im[[2]int{i % 7, i % 3}] += float64(i) / 3
	}
	fmt.Printf("%d %.4f\n", len(im), im[[2]int{0, 0}])

	s := []int{5, 2, 9, 1, 5, 6}
	sort.Ints(s)
	fmt.Println(s, sort.SearchInts(s, 6))
	pts := []Point{{3, 1, "c", nil}, {1, 2, "a", []string{"x"}}, {2, 0, "", nil}}
	sort.Slice(pts, func(i, j int) bool { return pts[i].X < pts[j].X })
	js, _ := json.Marshal(pts)
	fmt.Println(string(js))
	var back []Point
	fmt.Println(json.Unmarshal(js, &back), reflect.DeepEqual(back[0].Tags, []string{"x"}), back[2].Name == "")
	var anyv map[string]interface{}
	json.Unmarshal([]byte(`{"a":[1,2.5,"x",null,true],"b":{"c":1e3}}`), &anyv)
	fmt.Println(anyv)

	fmt.Println(strings.ToUpper("héllo wörld"), strings.Fields(" a b  c "), strings.Repeat("ab", 3), utf8.RuneCountInString("héllo"))
	fmt.Println(strings.Split("a,b,c", ","), strings.Contains("seafood", "foo"), strings.Index("chicken", "ken"))
	var b strings.Builder
	for i := 0; i < 5; i++ {
		fmt.Fprintf(&b, "%d-", i)
	}
	fmt.Println(b.String())

	fmt.Println(strconv.FormatFloat(math.Pi, 'g', -1, 64), strconv.Quote("tab\there"), strconv.FormatInt(-255, 16))
	f, _ := strconv.ParseFloat("1.0000000000000002", 64)
	fmt.Println(f, math.Sqrt(2), math.Sin(1), math.Exp(1), math.Log(10), math.Pow(2, 0.5), math.Floor(-1.5), math.Inf(1), -math.MaxFloat64)
	fmt.Printf("%08.3f|%-6s|%x|%X|%o|%b|%e|%G\n", 3.14159, "go", 255, "hi", 8, 5, 123456.789, 1e-10)

	fact := new(big.Int).MulRange(1, 50)
	fmt.Println(fact)
	r := new(big.Rat).SetFrac64(1, 3)
	r.Add(r, big.NewRat(1, 6))
	fmt.Println(r, new(big.Int).Exp(big.NewInt(2), big.NewInt(200), big.NewInt(1000000007)))

	h := sha256.Sum256([]byte("MIRAGE"))
	fmt.Println(hex.EncodeToString(h[:]))
	fmt.Printf("%x\n", md5.Sum(bytes.Repeat([]byte("go"), 10000)))
	fmt.Println(base64.StdEncoding.EncodeToString([]byte("x86-64 in a page")))

	re := regexp.MustCompile(`(\w+)@(\w+)\.com`)
	fmt.Println(re.FindAllStringSubmatch("a@b.com, c@d.com x@y.org", -1))
	fmt.Println(re.ReplaceAllString("mail me@home.com", "$2:$1"))

	v := reflect.ValueOf(Point{1, 2, "p", nil})
	for i := 0; i < v.NumField(); i++ {
		fmt.Print(v.Type().Field(i).Name, "=", v.Field(i), " ")
	}
	fmt.Println()
	var iface interface{} = 3.5
	switch x := iface.(type) {
	case int:
		fmt.Println("int", x)
	case float64:
		fmt.Println("float64", x)
	}
}
