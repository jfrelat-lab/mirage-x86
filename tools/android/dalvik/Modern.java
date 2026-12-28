// Modern.java — what came with Java 8 and later, compiled for a phone that has it (Android 8: nothing is rewritten by D8):
// interfaces with methods of their own, streams, java.util.regex, what maps and collections gained. A line a case.
import java.util.*;
import java.util.concurrent.atomic.*;
import java.util.function.*;
import java.util.regex.*;
import java.util.stream.*;

public class Modern {
    static StringBuilder out = new StringBuilder();
    static void say(String what, Object v) { out.append(what).append(' ').append(v).append('\n'); }
    static void fails(String what, Runnable r) { try { r.run(); say(what, "nothing"); } catch (RuntimeException e) { say(what, e.getClass().getName()); } }

    // ---- interfaces with methods of their own ----
    interface A { default String who() { return "A"; } default String twice() { return who() + who(); } static String made() { return "made"; } }
    interface B extends A { default String who() { return "B" + A.super.who(); } }
    interface C extends A { }
    static class Low implements C, B { }
    static class High extends Low { public String who() { return "H" + super.who(); } }
    interface D { default String who() { return "D"; } }
    static class Both implements A, D { public String who() { return A.super.who() + D.super.who(); } }
    static class Base { public String who() { return "base"; } }
    static class Kept extends Base implements A { }
    interface Needs { String one(); default String more() { return one() + "+"; } }
    abstract static class Half implements Needs { }
    static class Whole extends Half { public String one() { return "1"; } }
    enum Op implements IntBinaryOperator, A { PLUS { public int applyAsInt(int a, int b) { return a + b; } }, TIMES { public int applyAsInt(int a, int b) { return a * b; } public String who() { return "times"; } } }

    static void interfaces() {
        say("inherited", new Low().who() + " " + new Low().twice() + " " + A.made()); say("over", new High().twice()); say("both", new Both().twice()); say("a class first", new Kept().twice()); say("half", new Whole().more());
        say("enum", Op.PLUS.applyAsInt(3, 4) + Op.PLUS.twice() + Op.TIMES.applyAsInt(3, 4) + Op.TIMES.twice());
        A a = new A() { }; say("nothing of its own", a.twice()); Needs n = () -> "l"; say("a lambda", n.more());
        Function<Integer, Integer> f = x -> x + 1; say("functions", f.andThen(x -> x * 2).apply(3) + " " + f.compose((Integer x) -> x * 2).apply(3) + " " + Function.<String>identity().apply("i") + UnaryOperator.<String>identity().apply("u"));
        Predicate<String> e = String::isEmpty; say("predicates", e.negate().test("") + " " + e.or(s -> s.length() > 2).test("abc") + " " + e.and(s -> true).test("") + Predicate.isEqual(null).test(null) + Predicate.isEqual("a").test("a"));
        BiFunction<Integer, Integer, Integer> g = Math::max; Supplier<List<String>> mk = ArrayList::new; Consumer<List<String>> c = l -> l.add("a"); List<String> l = mk.get(); c.andThen(k -> k.add("b")).accept(l); say("more", g.andThen(x -> -x).apply(2, 5) + " " + l + BinaryOperator.minBy(Comparator.<Integer>naturalOrder()).apply(4, 2));
    }

    // ---- streams ----
    static class P { final String n; final int a; final String c; P(String n, int a, String c) { this.n = n; this.a = a; this.c = c; } String n() { return n; } int a() { return a; } String c() { return c; } public String toString() { return n + a; } }
    static final List<P> ALL = Arrays.asList(new P("Zoe", 31, "Lyon"), new P("Ada", 36, "Nice"), new P("Bob", 31, "Nice"), new P("Cid", 9, "Lyon"), new P("Eve", 72, "Metz"));
    static void streams() {
        say("filter", ALL.stream().filter(p -> p.a() > 30).map(P::n).collect(Collectors.toList())); say("sorted", ALL.stream().sorted(Comparator.comparingInt(P::a).thenComparing(P::n, Comparator.reverseOrder())).map(P::toString).collect(Collectors.joining(",", "[", "]")));
        say("grouped", new TreeMap<>(ALL.stream().collect(Collectors.groupingBy(P::c, Collectors.counting())))); say("in a tree", ALL.stream().collect(Collectors.groupingBy(P::c, TreeMap::new, Collectors.mapping(P::n, Collectors.joining("/")))));
        say("parted", ALL.stream().collect(Collectors.partitioningBy(p -> p.a() % 2 == 0))); say("a map", new TreeMap<>(ALL.stream().collect(Collectors.toMap(P::c, P::a, Integer::sum)))); fails("twice a key", () -> ALL.stream().collect(Collectors.toMap(P::c, P::a)));
        say("numbers", ALL.stream().mapToInt(P::a).summaryStatistics()); say("average", ALL.stream().mapToInt(P::a).average() + " " + IntStream.empty().average() + ALL.stream().collect(Collectors.averagingInt(P::a)));
        say("reduced", Stream.of(1, 2, 3, 4).reduce(0, Integer::sum) + " " + Stream.of(1, 2, 3).reduce((a, b) -> a * b + 1) + Stream.<Integer>empty().reduce(Integer::max)); say("least", ALL.stream().min(Comparator.comparing(P::n)).get() + " " + ALL.stream().max(Comparator.comparing(P::a)).get());
        say("cut", Stream.iterate(1, x -> x * 3).skip(2).limit(4).collect(Collectors.toList()) + " " + IntStream.rangeClosed(1, 5).boxed().collect(Collectors.toList()) + IntStream.range(0, 3).mapToObj(i -> "x" + i).collect(Collectors.toList()));
        List<String> seen = new ArrayList<>(); boolean any = Stream.of("a", "bb", "ccc", "dd").peek(seen::add).anyMatch(s -> s.length() == 2); say("lazy", any + " " + seen); say("matches", Stream.of(2, 4).allMatch(x -> x % 2 == 0) + " " + Stream.of(2, 4).noneMatch(x -> x > 3) + Stream.empty().allMatch(x -> false));
        say("flat", Stream.of("a b", "c", "").flatMap(s -> Arrays.stream(s.split(" "))).collect(Collectors.toList()) + " " + Stream.of(3, 1, 3, 2, 1).distinct().sorted(Comparator.reverseOrder()).collect(Collectors.toList())); say("found", Stream.of(5, 6).findFirst() + " " + Stream.empty().findAny() + Stream.of(1, 2, 3).count());
        say("arrays", Arrays.toString(Stream.of("q", "r").toArray(String[]::new)) + Arrays.toString(IntStream.of(3, 1, 2).sorted().toArray()) + Arrays.stream(new int[] { 1, 2, 3, 4 }, 1, 3).sum() + Arrays.stream(new double[] { .5, .25 }).sum()); say("kinds", IntStream.of(1, 2).asLongStream().sum() + " " + LongStream.rangeClosed(1, 20).reduce(1, (a, b) -> a * b) + " " + IntStream.of(1, 2).mapToDouble(x -> x / 4.0).max() + " " + DoubleStream.of(1, 2.5).mapToObj(Double::toString).collect(Collectors.joining("|")));
        say("letters", "héllo".chars().filter(c -> c > 'h').mapToObj(c -> "" + (char) c).collect(Collectors.joining())); say("finish", Stream.of("b", "a").collect(Collectors.collectingAndThen(Collectors.toCollection(TreeSet::new), t -> t.first())) + Stream.of(1, 2, 3).collect(Collectors.summingInt(x -> x)) + Stream.of(1, 2, 3).collect(Collectors.reducing(0, x -> x * x, Integer::sum)) + Stream.of(1, 9).collect(Collectors.maxBy(Comparator.naturalOrder())));
        say("own collector", Stream.of("x", "y").collect(StringBuilder::new, StringBuilder::append, StringBuilder::append)); say("concat", Stream.concat(Stream.of(1), Stream.of(2, 3)).map(String::valueOf).collect(Collectors.joining("-"))); fails("used twice", () -> { Stream<Integer> s = Stream.of(1); s.count(); s.count(); });
        List<Integer> order = new ArrayList<>(); IntStream.range(0, 4).forEach(order::add); Stream.of(9, 8).forEachOrdered(order::add); say("each", order); StringJoiner j = new StringJoiner(", ", "{", "}"); j.setEmptyValue("none"); say("joined", j + " " + j.add("a").add("b") + " " + j.length() + String.join("+", Arrays.asList("p", "q")));
        Optional<String> o = Optional.of("v"); say("optional", o.map(String::length) + " " + o.filter(s -> s.isEmpty()) + o.flatMap(s -> Optional.of(s + s)).get() + Optional.ofNullable(null).isPresent() + Optional.<String>empty().orElse("e") + Optional.<String>empty().orElseGet(() -> "g") + o.equals(Optional.of("v")) + OptionalInt.of(4) + OptionalDouble.empty()); fails("nothing there", () -> Optional.empty().get()); fails("said so", () -> Optional.empty().orElseThrow(IllegalStateException::new));
    }

    // ---- maps, lists, comparators ----
    static void gained() {
        Map<String, Integer> m = new TreeMap<>(); for (String w : "to be or not to be".split(" ")) m.merge(w, 1, Integer::sum); say("merged", m); m.computeIfAbsent("new", k -> k.length()); m.computeIfPresent("be", (k, v) -> v + 10); m.computeIfPresent("or", (k, v) -> null); m.compute("not", (k, v) -> v == null ? 1 : v * 5); say("computed", m + " " + m.getOrDefault("zz", -1) + m.putIfAbsent("to", 9) + m.putIfAbsent("add", 9));
        m.replaceAll((k, v) -> v + k.length()); say("replaced", m + " " + m.replace("to", 100) + m.replace("to", 100, 7) + m.remove("to", 8) + m.remove("to", 7)); StringBuilder b = new StringBuilder(); m.forEach((k, v) -> b.append(k).append(v)); say("each", b);
        List<Integer> l = new ArrayList<>(Arrays.asList(5, 3, 8, 1)); say("removed", l.removeIf(x -> x > 6) + " " + l); l.replaceAll(x -> x * 2); l.sort(null); say("sorted", l); l.sort(Comparator.reverseOrder()); say("back", l); Iterator<Integer> i = l.iterator(); i.next(); List<Integer> rest = new ArrayList<>(); i.forEachRemaining(rest::add); say("rest", rest);
        List<String> w = Arrays.asList("b", null, "a"); w.sort(Comparator.nullsFirst(Comparator.naturalOrder())); say("nulls first", w); w.sort(Comparator.nullsLast(Comparator.<String>naturalOrder().reversed())); say("nulls last", w); List<Map.Entry<String, Integer>> e = new ArrayList<>(m.entrySet()); e.sort(Map.Entry.<String, Integer>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey())); say("entries", e);
        AtomicInteger n = new AtomicInteger(5); say("atomic", n.getAndUpdate(x -> x * 2) + " " + n.updateAndGet(x -> x + 1) + " " + n.accumulateAndGet(4, Math::max) + n.getAndAccumulate(3, Integer::sum) + n); LongAdder a = new LongAdder(); a.add(5); a.increment(); say("adder", a + " " + a.sum());
        int[] p = { 1, 2, 3, 4 }; Arrays.parallelPrefix(p, Integer::sum); int[] q = new int[4]; Arrays.setAll(q, x -> x * x); say("filled", Arrays.toString(p) + Arrays.toString(q)); say("numbers", Integer.hashCode(-3) + " " + Long.hashCode(1L << 33) + Boolean.logicalXor(true, false) + Integer.compareUnsigned(-1, 1) + Integer.toUnsignedString(-1) + Integer.divideUnsigned(-1, 10) + Long.toUnsignedString(-1L) + Math.floorMod(-7, 3) + Math.floorDiv(-7, 3) + Double.compare(0.0, -0.0) + Character.isAlphabetic('é')); fails("exact", () -> Math.addExact(Integer.MAX_VALUE, 1)); fails("exactly", () -> Math.multiplyExact(1L << 40, 1L << 40)); fails("too wide", () -> Math.toIntExact(1L << 40));
        Objects.requireNonNull(n); say("objects", Objects.equals(null, null) + " " + Objects.hash(1, "a", null) + Objects.toString(null, "d") + Objects.isNull(null) + Objects.hashCode(null)); fails("null", () -> Objects.requireNonNull(null, "x")); Properties pr = new Properties(); pr.setProperty("a", "1"); say("properties", pr.getProperty("a") + pr.getProperty("b") + pr.getProperty("b", "z"));
        BitSet s = new BitSet(); s.set(1, 5); s.clear(3); say("bits", s + " " + s.cardinality() + s.nextClearBit(1) + s.nextSetBit(3) + s.length()); PriorityQueue<Integer> h = new PriorityQueue<>(Comparator.reverseOrder()); Collections.addAll(h, 3, 9, 4); say("heap", h.poll() + " " + h.poll() + h.size()); ArrayDeque<Integer> d = new ArrayDeque<>(); d.push(1); d.addLast(2); d.offerFirst(0); say("deque", d + " " + d.pollLast() + d.peek()); say("collections", Collections.nCopies(3, "x") + " " + Collections.frequency(Arrays.asList(1, 2, 1), 1) + Collections.disjoint(Arrays.asList(1), Arrays.asList(2)) + Collections.max(Arrays.asList(3, 7, 5)) + Collections.unmodifiableList(l)); fails("not to be changed", () -> Collections.unmodifiableList(l).add(1)); fails("while walked", () -> { for (Integer x : l) l.add(x); });
    }

    // ---- regular expressions ----
    static void match(String re, int flags, String... texts) {
        Pattern p; try { p = Pattern.compile(re, flags); } catch (PatternSyntaxException e) { say("re " + re, "wrong"); return; }
        for (String t : texts) { Matcher m = p.matcher(t); StringBuilder b = new StringBuilder(); b.append(m.matches()).append(m.lookingAt()); m.reset(); while (m.find()) { b.append(' ').append(m.start()).append('-').append(m.end()); for (int i = 1; i <= m.groupCount(); i++) b.append(',').append(m.group(i)).append('@').append(m.start(i)).append(':').append(m.end(i)); } say("re " + re.replace("\n", "~") + " " + flags + " " + t.replace("\n", "~").replace("\r", "^"), b); }
    }
    static void expressions() {
        match("(K|Q|R|B|N)?(a|b|c|d|e|f|g|h)?(1|2|3|4|5|6|7|8)?(x)?(a|b|c|d|e|f|g|h)(1|2|3|4|5|6|7|8)(=Q|=R|=B|=N)?(@[a-h][1-8])?(\\+|#)?([\\?\\!]*)?[\\s]*", 0, "Nbxd7+!", "e4", "exd8=Q#", "O-O");
        for (String re : new String[] { "[a-z&&[^aeiou]]+", "[a-z&&b-d]+", "[a-c[x-z]]+", "[^a-c[x-z]]+", "[a&&b]", "a(?i)b|c", "(?i:a)b", "a(?i)b(?-i)c", "x$", "x\\z", "x\\Z", "^b", "\\Ax", "\\p{Alpha}+", "\\P{Alpha}+", "\\p{Lower}\\p{Upper}?", "\\p{Punct}", "\\p{InGreek}", "\\p{IsLatin}+", "\\p{L}+", "\\pL", "\\Qa.b\\E+", "(a)(b)?\\1", "(a)\\10", "[\\w.-]+@", "[-a]+", "[a-]+", "[\\d-x]+", "a++b", "(?x) a b # c\n c", "\\/\\-\\\"", "(?<y>\\d{4})-(?<m>\\d\\d)", "\\x41\\u0042\\x{43}\\0103", "a{2,}?", "a{2}", "a{,2}", "[^\\]]+", "[]a]+", "[^]a]+", "(?s).+", "(?m)^.*$", ".+", "[\\[\\]{}()]+", "}", "]", "\\R", "\\h+", "\\s+", "\\S+", "[\\s\\S]", "[#&%~]+", "(?=b)b", "(?!b).", "(?<=a)b", "(?<!a)b", "\\bw\\w*\\b", "\\t|\\n", "\\cA", "", "a|", "|b", "(a|b)*c", "(?:ab)+", "[.]", "[$^]", "[a^]", "\\.", "\\$\\{(\\w+)\\}", "é+", "[é-ü]" })
            match(re, 0, "xabc", "aB", "x\n", "a.bb @a.b-c@", "2026-12 wow", "abab#&%{}[]()", "", "ABCC", "éα", "aab\naac\r\n\tC c", "${name}^$");
        match("😀|[😀-😂]+", 0, "a😁😀"); match("[^a]", 0, "😁a");
        for (String re : new String[] { "(", "a)", "[a", "*a", "a**", "\\", "a{", "a{1", "\\y", "(?q)", "[z-a]", "(?<1>a)", "\\k<n>", "a{2,1}", "(?<n>a)(?<n>b)", "[a-", "\\p{Nope}", "\\p{", "\\xZ", "x{99999999999}" }) match(re, 0, "a");
        match("ab c", Pattern.COMMENTS | Pattern.CASE_INSENSITIVE, "xABC"); match("^a.b$", Pattern.MULTILINE, "a.b\na-b", "aab\r\nacb"); match("a.b", Pattern.DOTALL, "a\nb"); match("a.b[", Pattern.LITERAL, "xa.b["); match("É", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE, "é"); match("^a$", Pattern.MULTILINE, "a\n", "\na");
        Matcher m = Pattern.compile("(\\w)(\\d)?").matcher("a1 b c3"); StringBuffer b = new StringBuffer(); while (m.find()) m.appendReplacement(b, m.group(2) == null ? "\\$0" : "$2$1"); m.appendTail(b); say("replacing", b); say("replaced", "a1b2".replaceAll("([a-z])(\\d)", "$2$1$1") + " " + "a.b.c".replaceFirst("\\.", "\\\\") + "aaa".replaceAll("a*", "x") + "abc".replaceAll("", "-") + "x1".replaceAll("(?<n>\\d)", "<${n}>") + Matcher.quoteReplacement("a$b\\") + Pattern.quote("a\\Eb") + "a\\Eb".matches(Pattern.quote("a\\Eb"))); fails("no such group", () -> "a".replaceAll("a", "$1"));
        for (String s : new String[] { "a,b,,c,,", ",a", "", "abc", "a1b22c" }) for (String re : new String[] { ",", "", "\\d+", "(?=b)", "[,]" }) for (int n : new int[] { 0, -1, 2 }) say("split " + s + " " + re + " " + n, Arrays.asList(s.split(re, n))); say("named", Pattern.compile("(?<k>\\w+)=(?<v>\\w+)").matcher("a=1").replaceAll("${v}=${k}")); say("as a test", Stream.of("a1", "b").filter(Pattern.compile("\\d").asPredicate()).collect(Collectors.toList()) + " " + Pattern.compile(",").splitAsStream("a,b").collect(Collectors.toList()) + Pattern.compile("a", 2).flags() + Pattern.compile("a.") + Pattern.compile("b").pattern());
        Matcher r = Pattern.compile("a").matcher("banana"); say("from there", r.find(2) + " " + r.start() + r.find() + r.start() + r.find() + r.hitEnd()); fails("nothing found", () -> Pattern.compile("a").matcher("b").group()); r.reset("aab").region(1, 3); say("a part", r.lookingAt() + " " + r.find() + r.regionStart());
    }

    public static String run() { interfaces(); streams(); gained(); expressions(); return out.toString(); }
    public static void main(String[] a) throws Exception { System.out.write(run().getBytes("UTF-8")); }
}
