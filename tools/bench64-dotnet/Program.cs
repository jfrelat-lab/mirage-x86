// bench64.mjs's .NET case: objects, a dictionary, JSON, a regular expression, LINQ, SHA-256.
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

Console.WriteLine("up");
var p = new P(); var d = new SortedDictionary<int, int>();
for (int i = 0; i < 200000; i++) { int k = p.Step(i) % 997; d[k] = d.GetValueOrDefault(k) + 1; }
string t = JsonSerializer.Serialize(d.ToDictionary(x => "k" + x.Key, x => x.Value));
var u = JsonSerializer.Deserialize<Dictionary<string, int>>(t)!;
string h = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(t)));
Console.WriteLine($"{p.X} {u.Count} {t.Length} {Regex.Matches(t, @"(\d)\1").Count} {u.Sum(x => Math.Sqrt(x.Value)):F6} {h}");

class P { public int X = 7; public int Step(int k) => X = (X * 31 + k) % 100003; }
