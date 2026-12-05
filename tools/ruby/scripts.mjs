// The Ruby corpus (tools/ruby/check.mjs): small scripts over the language and its standard library, run by
// CRuby 3.4 in Docker Hub's i386/ruby:3.4-alpine image -- on MIRAGE, and in Docker on the host (linux/386) --
// their outputs compared. A script: { files: { name: source } (the first is run: `ruby <it>`), argv: the
// command instead (`irb`, `sh -c ...`), stdin, stderr: true to compare it too, gems: [.gem files from
// rubygems.org put beside it] }. Outputs avoid the clock, process ids and randomness, or print their shape.
const main = (src) => ({ 'main.rb': src.replace(/^\n/, '') });

export const scripts = {
  // ---- the language ----------------------------------------------------------------------------------
  basics: { files: main(`
puts "Ruby #{RUBY_VERSION} on #{RUBY_PLATFORM}", RUBY_ENGINE
p ARGV, __FILE__, __method__.inspect, $0
x = [1, 'two', :three, 4.0, nil, true, 1..3, {a: 1, 'b' => [2]}]
p x; puts x.inspect.length; pp({deep: {nest: [1, {more: 'yes'}]}})
printf("%-6s|%6.2f|%+d|%x|%o|%e|%08.3f|%s\\n", 'left', 3.14159, 42, 255, 8, 12345.678, -3.5, [1, 2])
puts format('%05d %.3s %c %% %b', 42, 'abcdef', 65, 10), 'é'.length, 'é'.bytesize
a, (b, *c), d = 1, [2, 3, 4], 5; p [a, b, c, d]
def kw(a, b = 2, *rest, c:, d: 4, **opts, &blk) = [a, b, rest, c, d, opts, blk&.call]
p kw(1, c: 3), kw(1, 2, 3, 4, c: 5, e: 6) { :blk }
p defined?(foo), defined?(puts), defined?(String), [1, 2, 3].then { _1.sum }, 5.clamp(1, 3)
`), args: ['one', 'two'] },
  blocks_procs: { files: main(`
def twice; yield 1; yield 2; end
twice { |v| print v, ' ' }; puts
def maybe = block_given? ? yield : 'no block'
p maybe, maybe { 'block' }
pr = proc { |a, b| [a, b] }; la = lambda { |a, b| [a, b] }
p pr.call(1), pr.call(1, 2, 3), pr.call([4, 5]), pr.arity, la.arity, la.lambda?, pr.lambda?
begin; la.call(1); rescue ArgumentError => e; puts e.message; end
def ret_test; [1, 2, 3].each { |x| return x * 10 if x == 2 }; :never; end
p ret_test
counter = 0; inc = -> { counter += 1 }; 3.times { inc.() }; p counter
add = ->(a, b, c) { a + b + c }; p add.curry[1][2][3], add.curry.(1).(2, 3)
p %w[a b c].map(&:upcase), [1, 2, 3].map { it * 2 }, [[1, 2], [3, 4]].map { _1 + _2 }
m = 12.method(:+); p m.call(30), [1, 2].map(&10.method(:*)), m.owner, m.arity
compose = method(:Integer) >> ->(x) { x * 2 } >> :to_s.to_proc; p compose.call('21')
gen = Enumerator.new { |y| a, b = 0, 1; loop { y << a; a, b = b, a + b } }
p gen.take(15), gen.lazy.select(&:odd?).map { _1 * 3 }.first(5)
e = [1, 2, 3].each; p e.next, e.next, e.next; begin; e.next; rescue StopIteration; puts 'stop'; end
p (1..Float::INFINITY).lazy.map { _1 ** 2 }.reject(&:even?).first(4)
`) },
  metaprogramming: { files: main(`
class Ghost
  def method_missing(name, *args) = name.to_s.start_with?('say_') ? "#{name.to_s.sub('say_', '')}#{args.inspect}" : super
  def respond_to_missing?(name, priv = false) = name.to_s.start_with?('say_') || super
end
g = Ghost.new; p g.say_hello(1, 2), g.respond_to?(:say_x), g.respond_to?(:other)
begin; g.other; rescue NoMethodError => e; puts e.message[/undefined method '\\w+'/]; end
class Ghost; %w[a b].each { |n| define_method("get_#{n}") { n * 3 } }; end
p g.get_a, Ghost.instance_methods(false).sort, g.public_send(:get_b)
module Loud; def speak = super.upcase + '!'; end
class Dog; def speak = 'woof'; prepend Loud; end
p Dog.new.speak, Dog.ancestors.take(3)
module StrRefine; refine String do; def shout = upcase + '!!'; end; end
module UseIt; using StrRefine; def self.go = 'hi'.shout; end
p UseIt.go, 'hi'.respond_to?(:shout)
o = Object.new; o.instance_variable_set(:@x, 5); def o.twice = @x * 2
p o.twice, o.singleton_methods, o.instance_variables
class Meta; class << self; attr_accessor :conf; end; self.conf = {a: 1}; end; p Meta.conf
klass = Class.new(StandardError) { def message = 'dynamic' }; begin; raise klass; rescue => e; p e.message, e.class.superclass; end
p Comparable.instance_method(:between?).owner, 5.frozen?, :upcase.to_proc.call('str'), Integer === 3, (1..5) === 3
tp = []; t = TracePoint.new(:call) { |x| tp << x.method_id }; def traced = 1; t.enable { traced; traced }; p tp
p binding.local_variable_defined?(:g), eval('[g.class, 1 + 1]'), ObjectSpace.respond_to?(:each_object)
`) },
  pattern_matching: { files: main(`
def what(x)
  case x
  in Integer | Float => n if n > 100 then "big #{n}"
  in Integer then 'int'
  in [] then 'empty'
  in [1, *rest] then "starts with 1, rest #{rest}"
  in [*, :needle, *post] then "found needle before #{post}"
  in {name: String => name, age: Integer => age} if age >= 18 then "adult #{name}"
  in {name:} then "someone #{name}"
  in String if x.empty? then 'empty string'
  in ^$pinned then 'pinned'
  else 'other'
  end
end
$pinned = 'pin'
[150, 7, [], [1, 2, 3], [0, :needle, 9], {name: 'Ann', age: 30}, {name: 'Kid', age: 3}, '', 'pin', 2.5].each { puts what(_1) }
Point = Struct.new(:x, :y)
case Point.new(1, 2)
in [x, y] then p [:arr, x, y]
end
case Point.new(1, 2)
in {x:, y:} then p [:hash, x, y]
end
config = {db: {user: 'admin', pass: 'x', port: 5432}}
config => {db: {user:, port:}}; p user, port
r1 = (1 in Integer); r2 = ({a: 1} in {a: String}); p r1, r2
begin; 42 => String; rescue NoMatchingPatternError => e; p e.class, e.message; end
begin; {a: 1} => {b:}; rescue NoMatchingPatternKeyError => e; p e.key, e.message; end
`) },
  comparable_enumerable: { files: main(`
class Version
  include Comparable
  attr_reader :parts
  def initialize(s) = @parts = s.split('.').map(&:to_i)
  def <=>(o) = parts <=> o.parts
  def to_s = parts.join('.')
end
vs = %w[1.10.0 1.2.3 1.2.10 0.9].map { Version.new(_1) }
puts vs.sort.join(' '), vs.max, Version.new('1.2.3').between?(vs.min, vs.max), Version.new('2.0').clamp(vs.min, vs.max)
class Tree
  include Enumerable
  def initialize(*v) = @v = v
  def each(&) = (@v.each(&); self)
end
t = Tree.new(5, 3, 8, 1, 9, 2)
p t.sort, t.map { _1 * 2 }, t.select(&:even?), t.inject(:+), t.sum, t.minmax, t.sort_by { -_1 }, t.each_slice(2).to_a
p t.each_cons(3).first, t.include?(8), t.first(2), t.min(2), t.group_by(&:odd?), t.partition { _1 > 4 }, t.tally, t.to_set.class
p t.zip(t.map(&:to_s)).first(2), t.chunk_while { |a, b| b == a + 1 }.to_a, t.each_with_object([]) { |x, acc| acc.unshift(x) }
p t.reduce(1) { _1 * _2 }, t.find_index(8), t.uniq.size, t.each_with_index.max_by { |x, i| x * i }, t.lazy.map { _1 + 1 }.to_a
p %w[apple banana cherry].each_with_index.to_h, (1..10).step(3).to_a, 1.step(10, 4).to_a, ('a'..'e').each_entry.to_a.join
p [3, 1, 2].sort!.frozen?, [1, [2, [3, [4]]]].flatten(1), [1, 2, 3, 4].sum { _1.to_f / 2 }, (1..4).flat_map { [_1] * _1 }.tally.max_by(&:last)
`) },
  struct_data: { files: main(`
P = Struct.new(:x, :y) do
  def dist = Math.sqrt(x**2 + y**2)
end
a = P.new(3, 4); p a, a.dist, a.to_a, a.to_h, a == P.new(3, 4), a.eql?(P.new(3, 4)), a.members
a.x = 10; p a, P.new(1), (P.new(1, 2, 3) rescue $!.message)
K = Struct.new(:name, :age, keyword_init: true); p K.new(name: 'x', age: 2), K.keyword_init?
Coord = Data.define(:lat, :lng) do
  def to_s = format('(%.2f, %.2f)', lat, lng)
end
c = Coord.new(lat: 1.5, lng: 2.25); p c, c.frozen?, c.with(lng: 9), Coord.new(1, 2).to_h, Coord.members
puts c
begin; Coord.new(1); rescue ArgumentError => e; puts e.message; end
begin; c.instance_variable_set(:@lat, 0); rescue => e; p e.class; end
h = {P.new(1, 2) => 'struct key'}; p h[P.new(1, 2)], P.new(1, 2).hash == P.new(1, 2).hash
case c
in {lat: Float => lat} then p lat
end
`) },
  frozen_strings: { files: { 'main.rb': `# frozen_string_literal: true
s = 'literal'
p s.frozen?, String.new('x').frozen?, +s == s, (+s).frozen?, (-'abc').equal?(-'abc'), "#{s}!".frozen?
begin; s << 'more'; rescue FrozenError => e; p e.class, e.message, e.receiver; end
d = s.dup; d << '!'; p d, s.object_id == 'literal'.object_id
p 'hello world'.split.map(&:capitalize).join(' '), 'a-b_c d'.tr('-_', '  ').squeeze(' '), 'snake_case_word'.gsub(/_(\\w)/) { $1.upcase }
p 'The rain in Spain'.scan(/\\b\\w*ain\\b/), 'abc'.succ, 'az'.succ, 'zz99'.succ, 'x'.ljust(5, '.') + 'y'.center(5, '*') + 'z'.rjust(3)
p 'hello'.sub('l', 'L'), 'hello'.gsub(/[el]/, 'e' => 3, 'l' => '!'), 'Hello'.swapcase, 'abc'.each_char.to_a, '%s and %p' % ['s', 's']
p [65, 66, 67].pack('C*'), 'ABC'.unpack('C*'), [1, 2].pack('s>l<'), 'hello'.unpack1('H*'), ['68656c6c6f'].pack('H*'), [1.5].pack('E').bytes
p 'text' * 3, 'a,b;c'.split(/[,;]/), 'CamelCaseString'.gsub(/([A-Z])/) { '_' + $1.downcase }.delete_prefix('_'), 'abc'.start_with?('ab'), 'ruby'.sum
p 'line1\\nline2\\r\\nline3'.lines, 'line1\\nline2'.each_line.map(&:chomp), "  pad  ".strip, 'Mississippi'.count('s'), 'Mississippi'.squeeze, 'hello'[1..3], 'hello'[-3, 2]
` } },
  encodings: { files: main(`
s = 'Grüße, 世界! 🎉'
p s.encoding, s.length, s.bytesize, s.chars.last(3), s.reverse, s.upcase, s.bytes.first(6), s.valid_encoding?
p s.encode('UTF-16LE').bytesize, s.encode('UTF-16BE').bytes.first(4), 'café'.encode('ISO-8859-1').bytes, 'café'.encode('ISO-8859-1').encoding
p 'café'.unicode_normalize(:nfd).length, 'e\\u0301'.unicode_normalize(:nfc) == 'é', 'Ǆ'.downcase, 'ß'.upcase, 'İ'.downcase.bytes
bad = "abc\\xff\\xfedef".dup.force_encoding('UTF-8'); p bad.valid_encoding?, bad.scrub('?'), bad.scrub { |b| "<#{b.unpack1('H*')}>" }
begin; 'snowman ☃'.encode('ASCII'); rescue => e; p e.class, e.message; end
p 'snowman ☃'.encode('ASCII', undef: :replace), 'snowman ☃'.encode('ASCII', fallback: { '☃' => '*' }), "\\u00e9".ord, 233.chr(Encoding::UTF_8), 0x1F600.chr('UTF-8')
p Encoding.default_external, Encoding.default_internal, __ENCODING__, 'abc'.b.encoding, 'ü'.b, 'ü'.b.force_encoding('UTF-8') == 'ü'
p 'Ünïcödé'.each_grapheme_cluster.count, "👨‍👩‍👧".length, "👨‍👩‍👧".grapheme_clusters.length, 'ＡＢＣ'.unicode_normalize(:nfkc), 'Straße' =~ /SS/i, 'ÀÉÎ'.downcase
p 'Привет мир'.split.map(&:capitalize), '日本語テキスト'.each_char.select { _1 =~ /\\p{Katakana}/ }.join, 'abc' <=> 'abd', 'é'.casecmp?('É'), Encoding.name_list.include?('EUC-JP')
`) },
  bignums: { files: main(`
p 2**64, 2**200, -(2**100), 3**100 % 1000007, (2**100).bit_length, (2**100).class, 1 << 70, (1 << 70) >> 69
fact = (1..50).inject(:*); p fact, fact.digits.sum, fact.to_s.length, fact.to_s(36), fact.to_s(2).count('1')
p Integer.sqrt(10**40 + 12345), 7.pow(10**20, 10**9 + 7), (10**30).gcd(2**40 * 5**7), 12.lcm(18), 255.digits(16), -7 / 2, -7 % 3, 7.fdiv(2), -7.divmod(2), 7.remainder(-2)
fib = ->(n) { a, b = 0, 1; n.times { a, b = b, a + b }; a }; p fib.(300), fib.(1000) % 10**20
p 12345678901234567890 * 98765432109876543210, (10**50 + 1) / 3, (2**128).to_f, 1e20.to_i, (2**1000).to_s.length, 0x7fffffff + 1, -2**31 - 1, (2**62).class
p 100.digits.reverse, Integer('0b1011', 0) rescue p Integer('0b1011'), Integer('ff', 16), '0x1f'.hex, '777'.oct, 1_000_000.to_s.reverse.scan(/\\d{1,3}/).join(',').reverse
p (1..20).map { _1.odd? ? -_1 : _1 }.sum, (2**64 - 1) & 0xffff_ffff, ~5, 5 ^ 3, -1 >> 10, 6.bit_length, (2**65).pred.bit_length, 2**-2, 0**0
`) },
  floats: { files: main(`
p 0.1 + 0.2, 1.0 / 3, 2.0 / 3, 1e100, 1.23e-7, 100.0, 1e15, 1e16, 123456789.123456789, -0.0, 2.5.round, 3.5.round, (-2.5).round
p 2.675.round(2), 1.005.round(2), 1234.5678.round(-2), 1234.5678.floor(2), 1234.5678.ceil(1), 10.0 / 3 * 3, 1.1 * 1.1, 3.0 * 1.1
p Float::INFINITY, -Float::INFINITY, Float::NAN.nan?, (0.0 / 0.0).to_s, 1 / 0.0, Float::EPSILON, Float::MAX, Float::MIN, Float::DIG
p Math.sqrt(2), Math::PI, Math::E, Math.sin(1), Math.cos(Math::PI), Math.atan2(1, 1), Math.log(10), Math.log2(1024), Math.log10(0.001), Math.exp(1.5), Math.cbrt(27), Math.hypot(3, 4)
p Math.gamma(5.5), Math.lgamma(100), Math.erf(0.5), Math.erfc(0.5), Math.tanh(0.5), Math.asinh(1), 10.0**0.5, 2**0.5, 1.5**-2.5
p 0.1.rationalize(Rational(1, 100)), 0.5.to_r, 3.14.to_r, 1.0.next_float, 1.0.prev_float, 1e-320, 5e-324, 2.0**-1074, 1.7976931348623157e308 * 10
printf("%.17g %.20f %g %g %g %10.4e %a\\n", 0.1, 0.1, 1e-5, 123456789.0, 0.0001, Math::PI, 1.0)
p '%.2f' % 2.675, '%.0f' % 0.5, '%.0f' % 1.5, '%f' % 1e20, '%.3e' % 0, 12.0.to_s, 1e2.to_i, Float('1_000.5'), '3.7abc'.to_f, 1.23456e-300 * 1e-10
p [0.1, 0.2, 0.3].sum, [0.1] * 10 == [0.1] * 10, ([0.1] * 10).sum, ([0.1] * 10).inject(:+), 1e308 + 1e308, (0.1).floor(20), 12.345.truncate(1), -12.345.truncate
`) },
  rational_complex: { files: main(`
r = Rational(3, 4); p r, r + Rational(1, 4), r * 2, r / 3, r ** 2, r.to_f, r.numerator, Rational('0.75'), 3/4r, 1.5r, Rational(6, -8)
p (1..10).sum { Rational(1, _1) }, Rational(1, 3).round(2), Rational(7, 2).floor, Rational(-7, 2).ceil, Rational(1, 3) <=> 0.33, 0.75.to_r == r
c = Complex(3, 4); p c, c.abs, c.arg, c.conjugate, c * c, c + 1, c ** 2, c.polar, Complex.polar(1, Math::PI / 2).rectangular.map { _1.round(10) }
p Complex('1+2i'), 2i * 2i, Math.sqrt(-1) rescue p $!.class
p Complex(1, 1) ** Rational(1, 2), (1 + 2i).to_s, Complex(3, 0) == 3, Complex(1.5, -2).inspect, Rational(2**70, 3**40)
require 'bigdecimal'; require 'bigdecimal/util'
p BigDecimal('0.1') + BigDecimal('0.2'), (BigDecimal('1') / 3).round(20).to_s, BigDecimal('123.456').to_s('F'), '1.1'.to_d * 3, BigDecimal('2').sqrt(30).to_s
`) },
  exceptions: { files: main(`
class AppError < StandardError; def initialize(msg = 'app failed') = super; end
class DbError < AppError; end
def risky(n)
  raise DbError, "db #{n}" if n == 1
  raise ArgumentError if n == 2
  Integer('zz') if n == 3
  n
end
[0, 1, 2, 3].each do |n|
  r = begin; risky(n); rescue AppError => e then "app: #{e.message} (#{e.class.ancestors.take(3).join('<')})"
      rescue ArgumentError, TypeError => e then "arg: #{e.message}"; else 'fine'; ensure print "[ensure #{n}] " end
  puts r
end
tries = 0; begin; tries += 1; raise 'flaky' if tries < 3; puts "ok after #{tries}"; rescue; retry; end
x = catch(:found) { 10.times { |i| 10.times { |j| throw :found, [i, j] if i * j == 42 } }; nil }; p x
e = RuntimeError.new('boom'); p e.message, e.full_message(highlight: false).lines.first, e.backtrace
begin; begin; raise 'inner'; rescue => ie; raise TypeError, 'outer'; end; rescue => oe; p oe.message, oe.cause.message; end
def deep(n) = n.zero? ? raise('bottom') : deep(n - 1)
begin; deep(3); rescue => e; p e.backtrace.size >= 4, e.backtrace.first[/main.rb:\\d+/], e.backtrace_locations.first.lineno; end
p (Integer('x') rescue 'rescued modifier'), [ZeroDivisionError, (1 / 0 rescue $!.class)], Exception.new.message, StopIteration.superclass
warn 'to stderr'; $stderr.puts 'also stderr'
at_exit { puts 'at_exit 1' }; at_exit { puts 'at_exit 2' }
exit 3
`), stderr: true },
  // ---- the standard library ------------------------------------------------------------------------
  json: { files: main(`
require 'json'
d = {name: 'MIRAGE', n: [1, 2.5, -3e-5, 1e20, nil, true], nested: {'é' => "tab\\tq\\"", emoji: '🎉', big: 2**70}}
s = JSON.generate(d); puts s, JSON.pretty_generate(d)
back = JSON.parse(s); p back, back['n'].map(&:class), JSON.parse(s, symbolize_names: true)[:nested].keys
p JSON.parse('[1.0, 0.1, 1e400, -0, 123456789012345678901234567890]', decimal_class: nil) rescue p $!.class
p JSON.parse('{"a": [1, {"b": null}]}', object_class: Hash, array_class: Array)
p JSON.dump('x'), [1, 'a', nil].to_json, 1.0.to_json, (0.1 + 0.2).to_json, JSON('[1]'), 'ü'.to_json, JSON.generate('ü', ascii_only: true), JSON.generate("\\u2028", script_safe: true)
begin; JSON.parse('{bad json}'); rescue JSON::ParserError => e; p e.class, e.message[0, 40]; end
class Pt; def initialize(x) = @x = x; def to_json(*a) = ({pt: @x}.to_json(*a)); end; puts [Pt.new(1), Pt.new([2])].to_json
big = (1..2000).map { |i| {id: i, name: "item#{i}", tags: %w[a b c].rotate(i), score: i / 7.0} }
t = JSON.generate(big); p t.size, JSON.parse(t).sum { _1['score'] }.round(6), JSON.parse(t, symbolize_names: true).last
`) },
  set_time: { files: main(`
require 'set'; require 'time'; require 'date'
a = Set[1, 2, 3]; b = Set.new([3, 4]); p a | b, a & b, a - b, a ^ b, a.subset?(Set[1, 2, 3, 4]), a.add?(3), a.add?(9), a.to_a.sort, a.map { _1 * 2 }.class
p Set[[1, 2], [1, 2]].size, %w[x y x].to_set.size, Set[3, 1, 2].sort, a.group_by(&:odd?), a.include?(9), Set[1].frozen?
t = Time.at(1700000000).utc; p t, t.year, t.wday, t.yday, t.strftime('%Y-%m-%d %H:%M:%S %A %B %j %U %z %Z %s %e %-m %I%p %%'), t.iso8601, t.to_i
p Time.gm(2024, 2, 29, 12, 30, 45.5).iso8601(3), Time.utc(2000, 1, 1) + 86_400 * 365.25, Time.utc(2024, 3, 10) - Time.utc(2024, 1, 1), Time.utc(2024).monday?
p Time.parse('2024-07-04 10:20:30 UTC'), Time.iso8601('2020-02-02T02:02:02Z').to_i, Time.strptime('04/07/2024', '%d/%m/%Y').month, Time.at(0).utc.httpdate, Time.at(1e9).utc.rfc2822
p Time.at(1700000000, in: '+09:00').hour, Time.at(1700000000).zone, ENV['TZ'], Time.at(1700000000).utc_offset, Time.at(1700000000).localtime.to_s, Time.at(1.5).usec
d = Date.new(2024, 1, 31); p d >> 1, d + 30, d.leap?, d.cwday, d.strftime('%a %d %b'), (Date.new(2025, 1, 1) - d).to_i, Date.parse('2024-12-25').yday, d.next_month(13).to_s
p Date.valid_date?(2023, 2, 29), DateTime.new(2001, 2, 3, 4, 5, 6).iso8601, Date.today.class, (Date.new(2024, 1, 1)..Date.new(2024, 1, 7)).count(&:saturday?), Date::ABBR_DAYNAMES
`) },
  digest_random: { files: main(`
require 'digest'; require 'securerandom'; require 'base64'; require 'openssl'; require 'zlib'
s = 'The quick brown fox jumps over the lazy dog'
p Digest::MD5.hexdigest(s), Digest::SHA1.hexdigest(s), Digest::SHA256.hexdigest(s), Digest::SHA512.hexdigest(s)[0, 32], Digest::SHA256.base64digest('')
d = Digest::SHA256.new; 1000.times { d << 'x' }; p d.hexdigest, Digest::SHA384.digest('a').bytesize, Digest::RMD160.hexdigest('a') rescue p $!.class
p Base64.strict_encode64(s), Base64.urlsafe_encode64("\\xff\\xfe\\xfd".b), Base64.decode64('aGVsbG8='), [s].pack('m0') == Base64.strict_encode64(s)
p OpenSSL::HMAC.hexdigest('SHA256', 'key', s), OpenSSL::Digest.new('SHA224').hexdigest(s), OpenSSL::OPENSSL_LIBRARY_VERSION.start_with?('OpenSSL 3')
c = OpenSSL::Cipher.new('aes-128-cbc').encrypt; c.key = '0' * 16; c.iv = '1' * 16; ct = c.update(s) + c.final; p ct.unpack1('H*')
dc = OpenSSL::Cipher.new('aes-128-cbc').decrypt; dc.key = '0' * 16; dc.iv = '1' * 16; p dc.update(ct) + dc.final
p OpenSSL::PKCS5.pbkdf2_hmac(s, 'salt', 1000, 16, 'sha256').unpack1('H*'), Zlib.crc32(s), Zlib::Deflate.deflate(s * 10).bytesize, Zlib::Inflate.inflate(Zlib::Deflate.deflate(s)) == s
h = SecureRandom.hex(16); u = SecureRandom.uuid; p h.size, h.match?(/\\A\\h{32}\\z/), u.match?(/\\A\\h{8}-\\h{4}-4\\h{3}-[89ab]\\h{3}-\\h{12}\\z/), SecureRandom.random_bytes(10).bytesize
p SecureRandom.random_number(10).between?(0, 9), SecureRandom.alphanumeric(12).match?(/\\A[A-Za-z0-9]{12}\\z/), SecureRandom.hex(8) != SecureRandom.hex(8), Random.urandom(4).bytesize
r = Random.new(42); p r.rand, r.rand(100), r.bytes(4).unpack1('H*'), [1, 2, 3, 4, 5].shuffle(random: Random.new(7)), [*1..10].sample(3, random: Random.new(1)), Random.new(3).rand(1.5..2.5)
srand(1234); p rand(1000), rand, [1, 2, 3].shuffle
k = OpenSSL::PKey::RSA.new(1024); p k.n.num_bits, k.public_key.public?, k.private?
`) },
  stringio_csv: { files: main(`
require 'stringio'; require 'csv'
io = StringIO.new; io.puts 'line one'; io.print 'two', ' ', 3; io << "\\nfour\\n"; io.printf('%03d', 5); p io.string, io.pos
io.rewind; p io.gets, io.read(4), io.getc, io.readlines, io.eof?
r = StringIO.new("a\\nb\\nc"); p r.each_line.map(&:chomp), r.tap(&:rewind).each_char.first(3), StringIO.new('xyz').read.reverse
csv = "name,age,city\\nAnn,30,\\"Paris, FR\\"\\nBob,25,\\"Say \\"\\"hi\\"\\"\\"\\n"
t = CSV.parse(csv, headers: true); p t.headers, t.map(&:to_h), t['age'].map(&:to_i).sum, t.by_col[2]
p CSV.parse_line('1;2;"3;4"', col_sep: ';'), CSV.generate_line(['x', 'y,z', 'q"q', nil, 5]), CSV.generate { |c| c << [1, 2]; c << ['a b', "new\\nline"] }
File.write('out.csv', CSV.generate { |c| c << %w[id v]; 3.times { |i| c << [i, i * i] } })
CSV.foreach('out.csv', headers: true, converters: :numeric) { |row| print row['v'] + 1, ' ' }; puts
p CSV.read('out.csv').last, CSV.parse("a,b\\n1,2", headers: true, header_converters: :symbol).first.to_h
`) },
  erb_optparse: { files: main(`
require 'erb'; require 'optparse'
tpl = ERB.new(<<~T, trim_mode: '-')
  <%- items.each_with_index do |it, i| -%>
  <%= i + 1 %>. <%= it.upcase %><%= ' (last)' if i == items.size - 1 %>
  <%- end -%>
  Total: <%= items.size %> & escaped: <%= ERB::Util.html_escape('<i>&') %>
T
items = %w[alpha beta gamma]; puts tpl.result(binding)
puts ERB.new('Hi <%= name %>!').result_with_hash(name: 'MIRAGE')
opts = {verbose: false, level: 1, tags: []}
parser = OptionParser.new do |o|
  o.banner = 'Usage: main.rb [options] FILES'
  o.on('-v', '--[no-]verbose', 'Talk more') { opts[:verbose] = _1 }
  o.on('-l', '--level N', Integer, 'A level') { opts[:level] = _1 }
  o.on('-t', '--tag TAG', 'Add a tag') { opts[:tags] << _1 }
  o.on('--mode MODE', %w[fast slow], 'fast or slow') { opts[:mode] = _1 }
end
rest = parser.parse(ARGV); p opts, rest
puts parser.help
begin; parser.parse(%w[--level x]); rescue OptionParser::InvalidArgument => e; puts e.message; end
begin; parser.parse(%w[--nope]); rescue OptionParser::InvalidOption => e; puts e.message; end
begin; parser.parse(%w[--mode medium]); rescue => e; puts e.class, e.message; end
`), args: ['-v', '-l', '3', '--tag', 'a', '-tb', 'file1', '--', '-notopt'] },
  files: { files: main(`
require 'fileutils'; require 'pathname'; require 'tmpdir'; require 'find'
FileUtils.mkdir_p('out/a/b/c'); File.write('out/a/one.txt', "one\\n"); File.write('out/a/b/two.txt', 'two' * 100)
File.open('out/log.txt', 'w') { |f| f.puts 'first'; f.write 'second', "\\n"; f.print 'third' }
File.open('out/log.txt', 'a') { _1.puts ' appended' }
p File.read('out/log.txt'), File.readlines('out/log.txt', chomp: true), File.size('out/a/b/two.txt'), File.exist?('out/a/b/c'), File.directory?('out/a/b/c'), File.file?('out/a')
p Dir.glob('out/**/*').sort, Dir.children('out/a').sort, Dir['out/*.txt'], Dir.entries('out/a/b').sort, Dir.exist?('nope')
FileUtils.cp('out/a/one.txt', 'out/copy.txt'); FileUtils.mv('out/copy.txt', 'out/moved.txt'); File.rename('out/moved.txt', 'out/renamed.txt')
File.symlink('a/one.txt', 'out/link'); p File.symlink?('out/link'), File.readlink('out/link'), File.read('out/link'), File.lstat('out/link').symlink?, File.realpath('out/link')
FileUtils.cp_r('out/a', 'out/a2'); FileUtils.rm_rf('out/a2/b'); FileUtils.touch('out/empty'); FileUtils.rm('out/a/one.txt')
File.chmod(0o640, 'out/empty'); p File.stat('out/empty').mode.to_s(8), File.stat('out/empty').size, File.zero?('out/empty'), File.executable?('out/empty'), File.writable?('out')
File.utime(Time.at(1_000_000_000), Time.at(1_000_000_000), 'out/empty'); p File.mtime('out/empty').to_i, File.stat('out/empty').mtime.utc.year
pa = Pathname('out') / 'a' / 'b' / 'two.txt'; p pa.to_s, pa.extname, pa.basename('.txt').to_s, pa.dirname.to_s, pa.exist?, pa.read.size, Pathname('/usr/../etc/./x').cleanpath.to_s, pa.relative_path_from(Pathname('out/a/b/c')).to_s
p File.expand_path('x/../y', '/base'), File.join('a', 'b', 'c.rb'), File.basename('/p/q/r.tar.gz', '.gz'), File.extname('r.tar.gz'), File.split('/a/b/c'), File.absolute_path?('/x'), Dir.pwd
found = []; Find.find('out') { found << _1 }; p found.sort
Dir.mktmpdir { |d| File.write(File.join(d, 'tmp.txt'), 'x'); p File.exist?(File.join(d, 'tmp.txt')), d.start_with?('/tmp') }
File.open('out/rw.bin', 'w+b') { |f| f.write([1, 2, 3, 4].pack('N*')); f.seek(4); p f.read(4).unpack1('N'), f.pos, f.size; f.truncate(8); f.rewind; p f.read.bytesize }
p IO.readlines('out/a/b/two.txt', 10).size, File.foreach('out/log.txt').count, File.ftype('out/link'), File.identical?('out/log.txt', './out/log.txt'), File.fnmatch('*.rb', 'x.rb')
Dir.chdir('out/a') { p Dir.pwd, Dir['*'].sort }; p Dir.pwd
`) },
  processes: { files: main(`
require 'open3'
$stdout.sync = true
system('echo from system; exit 4'); p $?.exitstatus, $?.success?, system('true'), system('nonexistent-cmd-xyz'), $?.exitstatus
p \`echo backtick $((6 * 7))\`, $?.to_i, %x(printf '%s-' a b c), \`ls /w\`.split.sort
out, err, st = Open3.capture3('sh', '-c', 'echo out; echo err >&2; exit 2'); p out, err, st.exitstatus
o, s = Open3.capture2('tr a-z A-Z', stdin_data: 'shout'); p o, s.success?
Open3.popen3('cat -n') { |i, o, e, t| i.puts 'x'; i.puts 'y'; i.close; p o.read, t.value.success? }
p IO.popen(['echo', 'argv', 'form']).read, IO.popen('rev', 'r+') { |io| io.write 'stressed'; io.close_write; io.read }
pid = fork { puts 'child here'; exit! 7 }; Process.wait(pid); p $?.exitstatus, $?.pid == pid
r, w = IO.pipe; pid = fork { r.close; w.write "via pipe from #{Process.pid == Process.ppid ? 'self' : 'child'}"; w.close }
w.close; p r.read; Process.wait(pid)
p 3.times.map { |i| Process.wait2(fork { exit! i + 10 })[1].exitstatus }
pid = fork { exec('sh', '-c', 'exit 9') }; _, st = Process.wait2(pid); p st.exitstatus
pid = fork { sleep 10 }; Process.kill(:TERM, pid); _, st = Process.wait2(pid); p st.signaled?, st.termsig, st.exitstatus
got = []; trap(:USR1) { got << :usr1 }; Process.kill(:USR1, Process.pid); sleep 0.1; p got
p Process.respond_to?(:fork), Process.clock_gettime(Process::CLOCK_MONOTONIC).class, Process.uid, Process.euid, Process.getpgrp > 0, Process.getrlimit(:NOFILE).size
p spawn('echo spawned') && Process.wait.positive?, system('exit 1', exception: false), (system('exit 1', exception: true) rescue $!.class)
st = Process.wait2(spawn('sh', '-c', 'cat > spawned.txt', in: 'main.rb'))[1]; p st.success?, File.size('spawned.txt') == File.size('main.rb')
`) },
  threads: { files: main(`
q = Queue.new
producers = 3.times.map { |i| Thread.new { 5.times { |j| q << i * 10 + j } } }
producers.each(&:join); q.close
items = []; items << q.pop until q.empty?; p items.sort, q.closed?, q.pop
m = Mutex.new; count = 0
10.times.map { Thread.new { 1000.times { m.synchronize { count += 1 } } } }.each(&:join); p count
p Thread.new { 6 * 7 }.value, Thread.current.alive?, Thread.main == Thread.current, Thread.new { Thread.current[:x] = 1; Thread.current[:x] }.value
cv = ConditionVariable.new; ready = false; mx = Mutex.new
waiter = Thread.new { mx.synchronize { cv.wait(mx) until ready; :woken } }
sleep 0.05; mx.synchronize { ready = true; cv.signal }; p waiter.value
sq = SizedQueue.new(2); res = []
c = Thread.new { while (v = sq.pop); res << v; end }
10.times { sq.push _1 }; sq.close; c.join; p res, sq.max
t = Thread.new { raise 'in thread' }; t.report_on_exception = false rescue nil
begin; t.join; rescue => e; p e.message; end
p Thread.new { sleep 0.01; :slept }.join(5)&.value, Thread.new { Thread.stop; :resumed }.tap { sleep 0.05 until _1.status == 'sleep'; _1.run }.value
results = Array.new(4); 4.times.map { |i| Thread.new { results[i] = (1..20_000).sum * (i + 1) } }.each(&:join); p results
tl = Thread.new { Thread.current.name = 'worker'; Thread.current.name }; p tl.value, Thread.list.size >= 1
lazy = Thread.new { sleep }; sleep 0.05; p lazy.status; lazy.kill; lazy.join; p lazy.status, lazy.alive?
`) },
  fibers: { files: main(`
f = Fiber.new { |x| y = Fiber.yield(x * 2); z = Fiber.yield(y + 1); "done #{z}" }
p f.resume(5), f.resume(10), f.resume(:last), f.alive?
begin; f.resume; rescue FiberError => e; p e.class; end
gen = Fiber.new { 3.times { Fiber.yield _1 }; nil }; vals = []; while (v = gen.resume); vals << v; end; p vals
e = Enumerator.new { |y| y.yield 1, 2; y << 3; y.yield }; p e.next, e.next, e.next, e.size
words = %w[a b c].each; nums = [1, 2, 3].each
p loop.with_object([]) { |_, acc| acc << words.next + nums.next.to_s }
ex = [1, 2, 3].map; p ex.with_index(1).to_a, ex.with_index { |x, i| x * i }
fib = Enumerator.produce([0, 1]) { |a, b| [b, a + b] }.lazy.map(&:first); p fib.first(12)
chain = [1, 2].each + [3] + (4..5).each; p chain.to_a, chain.class
p Fiber.current.class, Fiber.new(blocking: true) { Fiber.current.blocking? }.resume, Enumerator::Lazy.instance_method(:eager).owner
ping = Fiber.new { |n| loop { n = Fiber.yield("ping #{n}") } }; p 3.times.map { ping.resume(_1) }
deep = Fiber.new { Fiber.new { Fiber.yield :inner }.resume.to_s + ' outer' }; p deep.resume
`) },
  ractor: { files: main(`
r = Ractor.new { Ractor.receive * 2 }
r.send 21; p r.take
rs = 4.times.map { |i| Ractor.new(i) { |n| (1..100_000).sum + n } }; p rs.map(&:take).sort
pipe = Ractor.new { loop { Ractor.yield Ractor.receive.upcase } }
%w[a b].each { pipe.send _1 }; p [pipe.take, pipe.take]
begin; Ractor.new { raise 'ractor boom' }.take; rescue Ractor::RemoteError => e; p e.cause.message; end
p Ractor.shareable?([1, 'x'.freeze].freeze), Ractor.shareable?(['x']), Ractor.make_shareable({a: [1]}).frozen?, Ractor.current.class
`) },
  sockets: { files: main(`
require 'socket'
srv = TCPServer.new('127.0.0.1', 0); port = srv.addr[1]
p srv.addr[0], srv.addr[3], port.between?(1024, 65535), srv.local_address.ipv4?
t = Thread.new do
  2.times do
    c = srv.accept
    line = c.gets; c.puts "echo: #{line.chomp.reverse}"; c.write c.read(5); c.close
  end
end
2.times do |i|
  s = TCPSocket.new('127.0.0.1', port)
  s.puts "hello #{i}"; s.write 'abcde'; p s.gets, s.read, s.remote_address.ip_port == port, s.peeraddr[3]
  s.close
end
t.join
begin; TCPSocket.new('127.0.0.1', port).close; p :connected_after; rescue => e; p e.class; end
srv.close
begin; TCPSocket.new('127.0.0.1', port); rescue Errno::ECONNREFUSED => e; p e.class; end
a, b = UNIXSocket.pair; a.send('datagram-ish', 0); p b.recv(100); a.puts 'line'; p b.gets; a.close; p b.read
File.unlink('/tmp/s.sock') rescue nil
us = UNIXServer.new('/tmp/s.sock'); th = Thread.new { cl = us.accept; cl.write cl.read.upcase; cl.close }
uc = UNIXSocket.new('/tmp/s.sock'); uc.write 'unix'; uc.close_write; p uc.read; th.join
r = Socket.getaddrinfo('localhost', 80, Socket::AF_INET, :STREAM).first; p r[0], r[3]
p Addrinfo.tcp('127.0.0.1', 8080).inspect_sockaddr, Socket.sockaddr_in(80, '127.0.0.1').bytesize, IPSocket.getaddress('127.0.0.1')
srv2 = TCPServer.new(0); s2 = Thread.new { c = srv2.accept_nonblock rescue IO.select([srv2]) && srv2.accept; c.puts 'nb'; c.close }
c2 = TCPSocket.new('localhost', srv2.addr[1]); p c2.gets, IO.select([c2], nil, nil, 1)&.first&.size; s2.join
`) },
  io_stdin: { files: main(`
$stdout.sync = true
first = $stdin.gets; p first, $stdin.lineno
rest = $stdin.each_line.map(&:chomp); p rest, $stdin.eof?, $stdin.read, $stdin.gets
STDOUT.write('w1', 'w2', "\\n"); $stdout.print('a', 'b', "\\n"); putc 'Z'; putc 10; $stdout << 'chained' << ' ' << 42 << "\\n"
$stdout.printf("%s|%s\\n", 1, 2); STDOUT.syswrite("sys\\n"); p $stdout.tty?, $stdin.tty?, $stdout.fileno, $stdin.isatty, STDOUT.sync
$, = nil; p [1, [2, [3]]].join(','), $/, $;.inspect
p IO.respond_to?(:copy_stream), File.open(__FILE__) { _1.readline }, __LINE__, __dir__
`), stdin: "first line\nsecond\nthird\n" },
  env_rbconfig: { files: main(`
require 'rbconfig'; require 'etc'
p ENV['HOME'], ENV['TZ'], ENV.fetch('NOPE', 'default'), ENV.key?('PATH'), ENV['LANG']
ENV['MINE'] = 'set'; p \`echo $MINE\`.chomp, ENV.delete('MINE'), ENV['MINE']
p RbConfig::CONFIG.values_at('host_os', 'host_cpu', 'MAJOR', 'MINOR', 'ruby_install_name', 'SOEXT', 'DLEXT'), RbConfig.ruby
p Etc.getpwuid(0).name, Etc.getpwnam('root').dir, Etc.getgrgid(0).name, Process.uid, Etc.nprocessors.positive?, Etc.uname[:sysname], Etc.uname[:machine]
p $LOAD_PATH.size > 3, $LOADED_FEATURES.any? { _1.end_with?('rbconfig.rb') }, Gem::VERSION, Gem.dir, Gem.path.size, Gem::Platform.local.to_s
p require('set'), require('json'), require('json'), defined?(Bundler), RUBY_COPYRIGHT[0, 30], RUBY_PATCHLEVEL, Encoding.default_external
p GC.start, GC.count.positive?, GC.stat[:heap_live_slots].positive?, ObjectSpace.count_objects[:TOTAL].positive?, RubyVM::InstructionSequence.compile('1 + 2').eval
p RubyVM::InstructionSequence.compile('a = 1; a + 2').disasm.lines.grep(/opt_plus/).size, Warning[:deprecated], $VERBOSE, $PROGRAM_NAME
`) },
  gc_heavy: { files: main(`
# allocation and collection: a few hundred thousand objects, strings, hashes, symbols; weak references
h = {}; 200_000.times { |i| h["key#{i}"] = [i, i.to_s * 2] }; p h.size, h['key199999'], h.sum { _2[0] } % 1_000_007
s = +''; 50_000.times { s << (_1 % 26 + 97).chr }; p s.size, s.count('a'), s.hash == s.dup.hash
arr = Array.new(100_000) { |i| (i * 7919) % 100_003 }.sort; p arr.first(3), arr.last, arr.bsearch { _1 >= 50_000 }, arr.uniq.size
syms = 10_000.times.map { "sym_#{_1}".to_sym }; p syms.last, Symbol.all_symbols.size > 10_000
require 'objspace'; p ObjectSpace.memsize_of('x' * 1000) >= 1000
wm = ObjectSpace::WeakMap.new; k = 'key'; wm[k] = 'val'; p wm[k], wm.key?(k)
10.times { GC.start }; p GC.count >= 10, h.delete('key0'), h.size, h.compare_by_identity.compare_by_identity?
memo = Hash.new { |hh, n| hh[n] = n < 2 ? n : hh[n - 1] + hh[n - 2] }; p memo[500] % 10**12
p (1..300_000).each_slice(1000).map(&:sum).max, 100_000.times.map { [_1 % 97, _1] }.group_by(&:first).size
`) },
  // ---- tools: irb fed through a pipe, gems ------------------------------------------------------------
  irb_pipe: { argv: ['irb', '--nocolorize'], stdin: "1 + 2\ndef sq(x) = x * x\nsq(12)\n[1, 2, 3].map { |x|\n  x * 10\n}\nclass Foo; def hi = 'hi'; end\nFoo.new.hi\nputs 'printed'\n'é'.bytes\n_ * 2\nexit\n" },
  irb_script: { argv: ['irb', '--noprompt', '--noecho'], stdin: "x = 6 * 7\nputs \"x is #{x}\"\nrequire 'json'\nputs JSON.generate(a: [x])\n" },
  gem_install: { argv: ['sh', '-c', 'gem install --local --no-document rainbow-3.1.1.gem && gem list rainbow && ruby -e \'require "rainbow"; Rainbow.enabled = true; p Rainbow("red").red.bright, Rainbow("x").bg(:blue).underline; puts Gem.loaded_specs["rainbow"].version\'; ls /usr/local/bundle/gems'],
    gems: ['rainbow-3.1.1.gem'] },
  gem_deps: { argv: ['sh', '-c', 'gem install --local --no-document pastel-0.8.0.gem 2>&1 | sort; ruby -e \'require "pastel"; pa = Pastel.new(enabled: true); p pa.green.on_red("ok"), pa.strip(pa.bold("plain")), pa.decorate("d", :blue, :bold); require "tty-color"; p TTY::Color.mode.class\'; gem uninstall -x tty-color 2>&1 | head -3; gem list --local | grep -cE "pastel|tty-color"'],
    gems: ['pastel-0.8.0.gem', 'tty-color-0.6.0.gem'] },
  bundler_inline: { argv: ['sh', '-c', 'mkdir -p vendor/cache && cp *.gem vendor/cache/ && printf "source \\"https://rubygems.org\\"\\ngem \\"rainbow\\", \\"3.1.1\\"\\n" > Gemfile && bundle install --local --quiet 2>&1; echo status $?; bundle exec ruby -e \'require "rainbow"; puts Rainbow("bundled").green\' 2>&1; cat Gemfile.lock | grep -v -i bundled -A0 | head -12; bundle list 2>&1 | tail -2'],
    gems: ['rainbow-3.1.1.gem'] },
};

// The .gem files: rubygems.org's, pinned by their sha256 (fetched once into ~/.cache/oasis/gems).
export const GEMS = {
  'rainbow-3.1.1.gem': '039491aa3a89f42efa1d6dec2fc4e62ede96eb6acd95e52f1ad581182b79bc6a',
  'pastel-0.8.0.gem': '481da9fb7d2f6e6b1a08faf11fa10363172dc40fd47848f096ae21209f805a75',
  'tty-color-0.6.0.gem': '6f9c37ca3a4e2367fb2e6d09722762647d6f455c111f05b59f35730eeb24332a',
};
