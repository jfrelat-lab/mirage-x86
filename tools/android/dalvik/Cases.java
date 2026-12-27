// Cases.java — Java's arithmetic, control, arrays, classes and exceptions, a line a case: the same class file runs on a
// Java machine, whose answers are the reference, and as a DEX in MIRAGE (tools/test-dalvik.mjs).
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;

public class Cases {
    static StringBuilder out = new StringBuilder();
    static void say(String name, String v) { out.append(name).append(' ').append(v).append('\n'); }
    static void say(String name, int v) { out.append(name).append(' ').append(v).append('\n'); }
    static void say(String name, long v) { out.append(name).append(' ').append(v).append('\n'); }
    static void say(String name, boolean v) { out.append(name).append(' ').append(v).append('\n'); }
    static void say(String name, float v) { out.append(name).append(' ').append(Float.floatToIntBits(v)).append('\n'); }
    static void say(String name, double v) { out.append(name).append(' ').append(Double.doubleToLongBits(v)).append('\n'); }

    static final int[] INTS = { 0, 1, -1, 2, 7, -7, 31, 32, 33, 255, 65535, 65536, 46341, 1000003, -1000003, Integer.MAX_VALUE, Integer.MIN_VALUE, Integer.MIN_VALUE + 1 };
    static final long[] LONGS = { 0, 1, -1, 7, -7, 63, 64, 4294967295L, 4294967296L, -4294967297L, 3037000500L, 1234567890123456789L, Long.MAX_VALUE, Long.MIN_VALUE, Long.MIN_VALUE + 1 };
    static final float[] FLOATS = { 0f, -0f, 1f, -1f, 0.1f, 3.5f, -3.5f, 1e10f, -1e10f, 1e30f, 16777217f, Float.MIN_VALUE, Float.MAX_VALUE, Float.POSITIVE_INFINITY, Float.NEGATIVE_INFINITY, Float.NaN };
    static final double[] DOUBLES = { 0, -0.0, 1, -1, 0.1, 2.5, -2.5, 1e10, -1e10, 1e19, -1e19, 1e300, 9007199254740993.0, Double.MIN_VALUE, Double.MAX_VALUE, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, Double.NaN };

    static void ints() {
        for (int a : INTS) {
            say("neg", -a); say("not", ~a); say("i2l", (long) a); say("i2f", (float) a); say("i2d", (double) a); say("i2b", (byte) a); say("i2c", (char) a); say("i2s", (short) a);
            say("lit8", (a + 5) + (a * 3) + (9 - a) + (a & 12) + (a | 3) + (a ^ 5) + (a << 3) + (a >> 2) + (a >>> 4)); say("lit16", (a + 1000) + (a * 1000) + (a & 1023) + (a | 4096) + (a ^ 999)); say("divl", a / 7 + a % 7 + a / -3 + a / 1000 + a % 1000);
            for (int b : INTS) {
                say("add", a + b); say("sub", a - b); say("mul", a * b); say("and", a & b); say("or", a | b); say("xor", a ^ b); say("shl", a << b); say("shr", a >> b); say("ushr", a >>> b);
                say("cmp", (a < b ? 1 : 0) + (a <= b ? 2 : 0) + (a > b ? 4 : 0) + (a >= b ? 8 : 0) + (a == b ? 16 : 0) + (a != b ? 32 : 0));
                try { say("div", a / b); say("rem", a % b); } catch (ArithmeticException e) { say("div", "zero"); }
                int c = a; c += b; c *= 3; c -= b; c ^= b; c <<= b; c |= b; c >>>= 1; c >>= b; c &= 0xffffff; say("two", c);
            }
        }
    }
    static void longs() {
        for (long a : LONGS) {
            say("lneg", -a); say("lnot", ~a); say("l2i", (int) a); say("l2f", (float) a); say("l2d", (double) a);
            for (int s : INTS) { say("lshl", a << s); say("lshr", a >> s); say("lushr", a >>> s); }
            for (long b : LONGS) {
                say("ladd", a + b); say("lsub", a - b); say("lmul", a * b); say("land", a & b); say("lor", a | b); say("lxor", a ^ b); say("lcmp", a < b); say("leq", a == b);
                try { say("ldiv", a / b); say("lrem", a % b); } catch (ArithmeticException e) { say("ldiv", "zero"); }
                long c = a; c += b; c *= 3; c -= b; c ^= b; c <<= 5; c |= b; c >>>= 1; say("ltwo", c);
            }
        }
    }
    static void reals() {
        for (float a : FLOATS) {
            say("fneg", -a); say("f2i", (int) a); say("f2l", (long) a); say("f2d", (double) a); say("f2b", (byte) a);
            for (float b : FLOATS) { say("fadd", a + b); say("fsub", a - b); say("fmul", a * b); say("fdiv", a / b); say("frem", a % b); say("fcmp", (a < b ? 1 : 0) + (a <= b ? 2 : 0) + (a > b ? 4 : 0) + (a >= b ? 8 : 0) + (a == b ? 16 : 0)); float c = a; c += b; c *= b; c /= 3; say("ftwo", c); }
        }
        for (double a : DOUBLES) {
            say("dneg", -a); say("d2i", (int) a); say("d2l", (long) a); say("d2f", (float) a);
            for (double b : DOUBLES) { say("dadd", a + b); say("dsub", a - b); say("dmul", a * b); say("ddiv", a / b); say("drem", a % b); say("dcmp", (a < b ? 1 : 0) + (a <= b ? 2 : 0) + (a > b ? 4 : 0) + (a >= b ? 8 : 0) + (a == b ? 16 : 0)); double c = a; c -= b; c *= b; c /= 3; say("dtwo", c); }
        }
    }

    static int dense(int n) { switch (n) { case 0: return 10; case 1: return 11; case 2: case 3: return 23; case 5: return 15; default: return -1; } }
    static String sparse(int n) { String s = ""; switch (n) { case -100000: s += "a"; case 7: s += "b"; break; case 1000000: s += "c"; break; default: s += "d"; } return s; }
    static void control() {
        for (int i = -1; i < 7; i++) say("dense", dense(i)); for (int i : new int[] { -100000, 7, 1000000, 0 }) say("sparse", sparse(i));
        int sum = 0; outer: for (int i = 0; i < 10; i++) { for (int j = 0; j < 10; j++) { if (j == i) continue outer; if (i * j > 40) break outer; sum += i * j; } } say("loops", sum);
        int n = 27, steps = 0; do { n = (n & 1) == 0 ? n / 2 : 3 * n + 1; steps++; } while (n != 1); say("collatz", steps);
        long a = 0, b = 1; for (int i = 0; i < 80; i++) { long t = a + b; a = b; b = t; } say("fib", b); say("fact", fact(20)); say("ack", ack(2, 5));
        boolean p = true, q = false; say("bool", p && !q || q); say("tern", (p ? 1.5f : 2.5f) + (q ? 1 : 2)); char ch = 'a'; ch += 2; say("char", ch); byte by = 127; by++; say("byte", by); short sh = -32768; sh--; say("short", sh);
    }
    static long fact(int n) { return n < 2 ? 1 : n * fact(n - 1); }
    static int ack(int m, int n) { return m == 0 ? n + 1 : n == 0 ? ack(m - 1, 1) : ack(m - 1, ack(m, n - 1)); }

    static void arrays() {
        byte[] b = { 1, -2, 127 }; short[] s = { 300, -300 }; char[] c = { 'x', 65535 }; long[] l = { 1L << 40, -5 }; float[] f = { 1.5f, 0.1f }; double[] d = { 1e100, -0.1 }; boolean[] z = { true, false, true }; int[][] g = new int[3][4]; String[] t = new String[2]; Object[] o = { "one", null, b };
        b[1] = (byte) 200; s[0] = (short) 70000; c[0]++; l[1] *= l[0]; f[1] += 0.2f; d[1] /= 3; z[1] ^= true; g[2][3] = 9; g[1] = new int[] { 4, 5 }; t[1] = "two";
        say("arr", b[0] + b[1] + b[2] + s[0] + s[1] + c[0] + c[1]); say("arrl", l[1]); say("arrf", f[1]); say("arrd", d[1]); say("arrz", z[0] && z[1] && z[2]); say("arrg", g[2][3] + g[1].length + g[0][0]); say("arrt", t[0] + t[1]); say("arro", o.length + (o[1] == null ? "null" : "no") + ((byte[]) o[2]).length);
        int[] k = INTS.clone(); k[0] = 99; say("clone", k[0] + INTS[0]); System.arraycopy(k, 0, k, 1, 5); say("copy", k[1] * 100 + k[2]);
        try { say("over", b[3]); } catch (ArrayIndexOutOfBoundsException e) { say("over", "caught"); } try { b[-1] = 0; } catch (IndexOutOfBoundsException e) { say("under", "caught"); } try { say("size", new int[-1].length); } catch (NegativeArraySizeException e) { say("size", "caught"); }
    }

    interface Shape { int area(); }
    static abstract class Named implements Shape { final String name; static int count; int made; Named(String n) { name = n; made = ++count; } public String toString() { return name + ":" + area() + "#" + made; } int twice() { return 2 * area(); } }
    static class Box extends Named { int w, h; Box(int w, int h) { this("box", w, h); } Box(String n, int w, int h) { super(n); this.w = w; this.h = h; } public int area() { return w * h; } }
    static class Cube extends Box { Cube(int s) { super("cube", s, s); } public int area() { return 6 * super.area(); } int twice() { return super.twice() + 1; } public boolean equals(Object o) { return o instanceof Cube && ((Cube) o).w == w; } public int hashCode() { return w; } }
    class Inner { int v = base * 2; int up() { base += v; return base; } }
    int base = 21;
    static class Late { static String when = order("Late"); static final int K = 5; static int n = K * 2; }
    static String trail = ""; static String order(String s) { trail += s; return s; }
    static void classes() {
        Named[] all = { new Box(2, 3), new Cube(2), new Box("b", 1, 1) }; int sum = 0; for (Named n : all) { say("shape", n.toString()); sum += n.twice(); } say("sum", sum); say("count", Named.count);
        Object o = all[1]; say("inst", (o instanceof Shape) + "," + (o instanceof Box) + "," + (o instanceof String) + "," + (all[0] instanceof Cube)); say("eq", o.equals(new Cube(2)) + "," + o.equals(all[0]) + "," + o.equals(null));
        try { say("cast", ((String) o).length()); } catch (ClassCastException e) { say("cast", "caught"); } Cases c = new Cases(); Inner i = c.new Inner(); say("inner", i.up() + c.base);
        trail += "<"; int n = Late.n; trail += ">"; say("late", trail + n + Late.when); final int cap = sum; Runnable r = new Runnable() { public void run() { say("anon", cap + 1); } }; r.run();
        Object[] list = all; say("list", list[2].toString()); int[] w = new int[1]; synchronized (w) { w[0]++; } say("sync", w[0]);
    }

    static class Own extends Exception { final int code; Own(String m, int c) { super(m); code = c; } }
    static int nested(int n) throws Own { try { if (n == 0) throw new Own("zero", 7); if (n == 1) return 1; int[] z = null; if (n == 2) return z[0]; if (n == 3) return 5 / (n - 3); return 4; } catch (NullPointerException e) { return -2; } finally { trail += n; } }
    static void exceptions() {
        trail = ""; for (int i = 0; i < 5; i++) { try { say("nest", nested(i)); } catch (Own e) { say("own", e.getMessage() + e.code); } catch (ArithmeticException e) { say("run", "zero"); } } say("trail", trail);
        try { String s = null; say("len", s.length()); } catch (NullPointerException e) { say("npe", "caught"); } try { Cases c = null; c.base = 1; } catch (NullPointerException e) { say("npf", "caught"); }
        try { try { throw new IllegalStateException("in"); } finally { say("fin", "ran"); } } catch (IllegalStateException e) { say("out", e.toString()); } int x = 1; try { x = 2; Object o = null; o.hashCode(); x = 3; } catch (Exception e) { x += 10; } say("x", x);
        try { deep(0); } catch (StackOverflowError e) { say("deep", "caught"); } try { throw new RuntimeException("why", new Own("cause", 1)); } catch (RuntimeException e) { say("cause", e.getCause().getMessage()); }
    }
    static int deep(int n) { return deep(n + 1) + 1; }

    static void library() {
        ArrayList<Object> l = new ArrayList<Object>(); for (int i = 0; i < 5; i++) l.add(i * i); l.add("s"); l.remove(1); l.remove((Object) 9); say("al", l.size() + "," + l.get(1) + "," + l.contains(16) + "," + l.indexOf("s")); int t = 0; for (Object o : l) if (o instanceof Integer) t += (Integer) o; say("alt", t);
        HashMap<Object, String> m = new HashMap<Object, String>(); m.put("a", "1"); m.put(5, "five"); m.put("a", "2"); m.put(null, "n"); say("hm", m.size() + m.get("a") + m.get(5) + m.get(null) + m.get("z") + m.containsKey(5)); try { l.get(9); } catch (IndexOutOfBoundsException e) { say("get", "caught"); }
        String s = "Hello, World"; say("str", s.length() + s.substring(7) + s.substring(0, 4) + s.indexOf("o") + s.lastIndexOf('o') + s.charAt(4) + s.toUpperCase() + s.startsWith("Hell") + s.contains("lo,") + s.equalsIgnoreCase("hello, world") + s.hashCode() + "  x ".trim() + s.equals("Hello") + "h\u00e9\u20ac\ud83d\ude00".length());
        say("num", Integer.parseInt("-123") + Integer.valueOf(7)); try { Integer.parseInt("1x"); } catch (NumberFormatException e) { say("nfe", e.getMessage()); } say("fmt", "" + 1.5f + ' ' + 0.1f + ' ' + 100.0 + ' ' + 0.1 + ' ' + true + ' ' + 'c' + ' ' + 12345678901L + ' ' + 3f + ' ' + null);
        say("math", Math.round(2.5f) + "," + Math.round(-2.5f) + "," + Math.round(1e20f) + "," + Math.abs(-5) + "," + Math.max(3, 9) + "," + Math.min(3L, 9L)); say("sqrt", Math.sqrt(2)); say("floor", Math.floor(-1.5));
    }

    static String run() { ints(); longs(); reals(); control(); arrays(); classes(); exceptions(); library(); return out.toString(); }
    public static void main(String[] a) { System.out.print(run()); }
}
