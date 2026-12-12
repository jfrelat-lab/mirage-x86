// The PHP corpus's cases (tools/php-corpus.mjs): well-known Composer packages, each with a small program that
// prints what it does. `deps` are composer require's arguments (resolved once, then pinned by composer.lock),
// `main` the program (run as php main.php in the case's directory), `norm` [regex, replacement] pairs applied
// to both outputs (times, memory), `args` more of php's command line. `mbstring`: the package needs ext-mbstring,
// which Docker Hub's PHP is built without: Symfony's polyfill stands in for it.
export const CASES = {
  monolog: { deps: ['monolog/monolog:^3'], main: `<?php
require 'vendor/autoload.php';
use Monolog\\Logger; use Monolog\\Handler\\StreamHandler; use Monolog\\Formatter\\LineFormatter; use Monolog\\Processor\\PsrLogMessageProcessor;
$h = new StreamHandler('php://stdout'); $h->setFormatter(new LineFormatter("%channel%.%level_name%: %message% %context%\\n"));
$log = new Logger('app', [$h], [new PsrLogMessageProcessor()]);
$log->info('User {user} logged in', ['user' => 'ada']); $log->warning('Disk at {pct}%', ['pct' => 91]); $log->error('Failed', ['code' => 500]);
` },
  twig: { deps: ['twig/twig:^3'], main: `<?php
require 'vendor/autoload.php';
$twig = new Twig\\Environment(new Twig\\Loader\\ArrayLoader([
  'base' => '<h1>{% block title %}{% endblock %}</h1>{% block body %}{% endblock %}',
  'page' => '{% extends "base" %}{% block title %}{{ title|upper }}{% endblock %}{% block body %}<ul>{% for i in items %}<li>{{ loop.index }}. {{ i.name|e }} {{ i.price|number_format(2) }}</li>{% endfor %}</ul>{{ items|length }} items, total {{ items|map(i => i.price)|reduce((a, b) => a + b) }}{% endblock %}',
]));
echo $twig->render('page', ['title' => 'Shop', 'items' => [['name' => 'Tea <green>', 'price' => 3.5], ['name' => 'Cake', 'price' => 12]]]), "\\n";
` },
  'symfony-console': { deps: ['symfony/console:^7'], main: `<?php
require 'vendor/autoload.php';
use Symfony\\Component\\Console\\{Application, Command\\Command, Input\\InputInterface, Input\\InputArgument, Input\\InputOption, Output\\OutputInterface, Helper\\Table, Input\\ArrayInput, Output\\BufferedOutput};
$app = new Application('demo', '1.0'); $app->setAutoExit(false);
$app->add(new class extends Command {
  protected function configure(): void { $this->setName('greet')->addArgument('who', InputArgument::REQUIRED)->addOption('times', 't', InputOption::VALUE_REQUIRED, '', 1); }
  protected function execute(InputInterface $in, OutputInterface $out): int {
    for ($i = 0; $i < $in->getOption('times'); $i++) $out->writeln('Hello ' . $in->getArgument('who'));
    (new Table($out))->setHeaders(['n', 'square'])->setRows(array_map(fn($n) => [$n, $n * $n], range(1, 3)))->render();
    return Command::SUCCESS;
  }
});
$out = new BufferedOutput(); $code = $app->run(new ArrayInput(['command' => 'greet', 'who' => 'PHP', '-t' => 2]), $out); echo $out->fetch(), "exit $code\\n";
` },
  'symfony-yaml': { deps: ['symfony/yaml:^7'], main: `<?php
require 'vendor/autoload.php';
use Symfony\\Component\\Yaml\\Yaml;
$d = Yaml::parse("name: demo\\nversion: 1.2\\ntags: [a, b]\\nnested:\\n  on: true\\n  date: 2024-05-01\\n  list:\\n    - {x: 1}\\n    - {x: 2}\\n");
var_export($d['nested']['on']); echo ' ', $d['version'], ' ', implode(',', $d['tags']), "\\n";
echo Yaml::dump(['app' => ['debug' => false, 'servers' => ['a.example', 'b.example'], 'ratio' => 0.25]], 4, 2);
` },
  'symfony-var-dumper': { deps: ['symfony/var-dumper:^7'], main: `<?php
require 'vendor/autoload.php';
use Symfony\\Component\\VarDumper\\Cloner\\VarCloner; use Symfony\\Component\\VarDumper\\Dumper\\CliDumper;
$d = new CliDumper(null, null, CliDumper::DUMP_LIGHT_ARRAY); $d->setColors(false);
echo $d->dump((new VarCloner())->cloneVar(['a' => 1, 'b' => [true, null, 1.5], 'c' => 'text', 'o' => new ArrayObject([1, 2])]), true);
` },
  'symfony-string': { deps: ['symfony/string:^7'], main: `<?php
require 'vendor/autoload.php';
use function Symfony\\Component\\String\\u;
echo u('hello_wonderful world')->camel(), ' ', u('HelloWorld')->snake(), ' ', u('  trim me ')->trim()->title(true), ' ', u('Ça va très bien')->ascii(), ' ', u('abcdef')->truncate(4, '…'), "\\n";
echo implode('|', u('a,b;c')->split(',')), ' ', u('Straße')->upper(), ' ', u('日本語テキスト')->length(), "\\n";
` },
  'league-commonmark': { mbstring: true, deps: ['league/commonmark:^2'], main: `<?php
require 'vendor/autoload.php';
$c = new League\\CommonMark\\GithubFlavoredMarkdownConverter(['html_input' => 'strip']);
echo $c->convert("# Title\\n\\nSome *emphasis*, **strong** and \`code\`.\\n\\n- [x] done\\n- [ ] todo\\n\\n| a | b |\\n|---|---|\\n| 1 | 2 |\\n\\nhttps://example.org ~~old~~\\n");
` },
  parsedown: { mbstring: true, deps: ['erusev/parsedown:^1.7'], main: `<?php
require 'vendor/autoload.php';
echo (new Parsedown())->text("Hello _Parsedown_!\\n\\n1. one\\n2. two\\n\\n> quote\\n\\n    code block\\n\\n[link](https://example.org)"), "\\n";
` },
  'php-parser': { deps: ['nikic/php-parser:^5'], main: `<?php
require 'vendor/autoload.php';
use PhpParser\\{ParserFactory, NodeDumper, PrettyPrinter, NodeTraverser, NodeVisitorAbstract, Node};
$ast = (new ParserFactory())->createForNewestSupportedVersion()->parse('<?php function add(int $a, int $b): int { return $a + $b; } echo add(1, 2);');
$t = new NodeTraverser(); $t->addVisitor(new class extends NodeVisitorAbstract { public function leaveNode(Node $n) { if ($n instanceof Node\\Scalar\\Int_) return new Node\\Scalar\\Int_($n->value * 10); } });
$ast = $t->traverse($ast);
echo (new PrettyPrinter\\Standard())->prettyPrintFile($ast), "\\n", count((new PhpParser\\NodeFinder())->findInstanceOf($ast, Node\\Param::class)), " params\\n";
echo substr((new NodeDumper())->dump($ast[1]), 0, 120), "\\n";
` },
  carbon: { deps: ['nesbot/carbon:^3'], main: `<?php
require 'vendor/autoload.php';
use Carbon\\Carbon; use Carbon\\CarbonInterval;
Carbon::setTestNow(Carbon::create(2024, 1, 31, 12, 0, 0, 'UTC'));
$d = Carbon::now();
echo $d->toDateTimeString(), ' | ', $d->copy()->addMonthNoOverflow()->toDateString(), ' | ', $d->copy()->subDays(3)->diffForHumans(), ' | ', $d->isLeapYear() ? 'leap' : 'no', "\\n";
echo Carbon::parse('2024-12-25')->diffInDays($d), ' | ', $d->copy()->startOfWeek()->format('l jS F'), ' | ', CarbonInterval::minutes(135)->cascade()->forHumans(), ' | ', $d->locale('fr')->isoFormat('dddd D MMMM YYYY'), "\\n";
` },
  'ramsey-uuid': { deps: ['ramsey/uuid:^4'], main: `<?php
require 'vendor/autoload.php';
use Ramsey\\Uuid\\Uuid;
echo Uuid::uuid5(Uuid::NAMESPACE_URL, 'https://php.net'), ' ', Uuid::uuid3(Uuid::NAMESPACE_DNS, 'example.org'), "\\n";
$u = Uuid::uuid4(); echo preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', $u->toString()) ? 'v4 ok' : 'v4 bad', ' ', Uuid::isValid('nope') ? 'y' : 'n', ' ', Uuid::fromString('6ba7b810-9dad-11d1-80b4-00c04fd430c8')->getVersion(), "\\n";
$v7 = Uuid::uuid7(); echo $v7->getVersion(), ' ', strlen($v7->getBytes()), "\\n";
` },
  'guzzle-psr7': { deps: ['guzzlehttp/psr7:^2'], main: `<?php
require 'vendor/autoload.php';
use GuzzleHttp\\Psr7\\{Request, Response, Uri, UriResolver, Utils, Message, Query};
$r = (new Request('POST', 'https://user@api.example.org:8443/v1/items?q=a+b&n=2#top', ['Content-Type' => 'application/json'], json_encode(['x' => 1])))->withAddedHeader('X-Trace', 'abc');
echo Message::toString($r), "\\n---\\n";
$u = new Uri('http://example.org/a/b/../c?x=1'); echo UriResolver::resolve($u, new Uri('../d?y=2')), ' ', json_encode(Query::parse('a=1&b[]=2&b[]=3')), "\\n";
echo Message::toString(new Response(404, ['X-A' => 'b'], Utils::streamFor('not here'))), "\\n";
` },
  'doctrine-inflector': { mbstring: true, deps: ['doctrine/inflector:^2'], main: `<?php
require 'vendor/autoload.php';
$i = Doctrine\\Inflector\\InflectorFactory::create()->build();
foreach (['person', 'child', 'category', 'analysis', 'octopus', 'news'] as $w) echo $w, '->', $i->pluralize($w), ' ';
echo "\\n", $i->singularize('mice'), ' ', $i->tableize('ModelName'), ' ', $i->classify('model_name'), ' ', $i->camelize('model_name'), ' ', $i->urlize('Hello World! Ça va?'), "\\n";
` },
  phpdotenv: { deps: ['vlucas/phpdotenv:^5'], main: `<?php
require 'vendor/autoload.php';
file_put_contents(__DIR__ . '/.env', "APP_NAME=\\"My App\\"\\nDEBUG=true\\nURL=https://\\\${HOST}:8080\\nHOST=example.org\\n# comment\\nEMPTY=\\nQUOTED='a b c'\\n");
$d = Dotenv\\Dotenv::createImmutable(__DIR__); $v = $d->load(); $d->required(['APP_NAME', 'DEBUG'])->notEmpty();
echo json_encode($v), "\\n";
try { $d->required('MISSING'); } catch (Dotenv\\Exception\\ValidationException $e) { echo $e->getMessage(), "\\n"; }
` },
  'league-csv': { deps: ['league/csv:^9'], main: `<?php
require 'vendor/autoload.php';
use League\\Csv\\{Reader, Writer, Statement};
$csv = Reader::createFromString("name,age,city\\nAda,36,London\\n\\"Grace, Rear Admiral\\",85,Arlington\\nLinus,54,Portland\\n"); $csv->setHeaderOffset(0);
foreach (Statement::create()->where(fn($r) => $r['age'] > 40)->orderBy(fn($a, $b) => strcmp($a['name'], $b['name'])) ->process($csv) as $r) echo $r['name'], ' (', $r['age'], ') ';
echo "\\n"; $w = Writer::createFromString(); $w->insertOne(['a', 'b "quoted"', "multi\\nline"]); $w->insertAll([[1, 2.5, true], [null, '', 'x']]); echo $w->toString();
` },
  'brick-math': { deps: ['brick/math:^0.12'], main: `<?php
require 'vendor/autoload.php';
use Brick\\Math\\{BigInteger, BigDecimal, BigRational, RoundingMode};
echo BigInteger::of(2)->power(200), "\\n", BigInteger::of('123456789012345678901234567890')->mod(97), ' ', BigInteger::of(100)->gcd(75), "\\n";
echo BigDecimal::of('0.1')->plus('0.2'), ' ', BigDecimal::of(10)->dividedBy(3, 20, RoundingMode::HALF_UP), ' ', BigRational::of('1/3')->plus('1/6'), ' ', BigDecimal::of('2')->sqrt(30), "\\n";
` },
  mustache: { deps: ['mustache/mustache:^2.14'], args: ['-d', 'error_reporting=E_ALL&~E_DEPRECATED'], main: `<?php
require 'vendor/autoload.php';
echo (new Mustache_Engine(['entity_flags' => ENT_QUOTES]))->render("Hello {{name}}!\\n{{#items}}- {{label}}{{#hot}} (hot){{/hot}}\\n{{/items}}{{^items}}none{{/items}}{{{raw}}} {{esc}}\\n", ['name' => 'World', 'items' => [['label' => 'a', 'hot' => true], ['label' => 'b']], 'raw' => '<b>', 'esc' => '<i>']);
` },
  'php-markdown': { deps: ['michelf/php-markdown:^2'], main: `<?php
require 'vendor/autoload.php';
echo Michelf\\MarkdownExtra::defaultTransform("Term\\n: Definition\\n\\nA footnote[^1].\\n\\n[^1]: The note.\\n\\n~~~\\ncode\\n~~~\\n\\n| x | y |\\n|---|---|\\n| 1 | 2 |\\n");
` },
  'expression-language': { deps: ['symfony/expression-language:^7'], main: `<?php
require 'vendor/autoload.php';
$e = new Symfony\\Component\\ExpressionLanguage\\ExpressionLanguage();
echo $e->evaluate('1 + 2 * 3'), ' ', var_export($e->evaluate('user.age >= 18 and user.name matches "/^A/"', ['user' => (object) ['age' => 36, 'name' => 'Ada']]), true), ' ', $e->evaluate('[1, 2, 3][1] ~ "x"'), "\\n";
echo $e->compile('a.b * 2 + c[0]', ['a', 'c']), "\\n";
` },
  slim: { deps: ['slim/slim:^4', 'slim/psr7:^1'], main: `<?php
require 'vendor/autoload.php';
use Psr\\Http\\Message\\{ResponseInterface as Res, ServerRequestInterface as Req};
use Slim\\Factory\\AppFactory; use Slim\\Psr7\\Factory\\ServerRequestFactory;
$app = AppFactory::create(); $app->addRoutingMiddleware(); $app->addErrorMiddleware(false, false, false);
$app->get('/hello/{name}', function (Req $q, Res $r, array $a) { $r->getBody()->write("Hello, {$a['name']}"); return $r; });
$app->post('/sum', function (Req $q, Res $r) { $b = json_decode((string) $q->getBody(), true); $r->getBody()->write(json_encode(['sum' => array_sum($b)])); return $r->withHeader('Content-Type', 'application/json'); });
$f = new ServerRequestFactory();
foreach ([['GET', '/hello/Slim', ''], ['POST', '/sum', '[1,2,39]'], ['GET', '/nope', '']] as [$m, $p, $b]) {
  $q = $f->createServerRequest($m, $p); $q->getBody()->write($b); $q->getBody()->rewind();
  $res = $app->handle($q); echo $m, ' ', $p, ' -> ', $res->getStatusCode(), ' ', $res->getHeaderLine('Content-Type'), ' ', substr((string) $res->getBody(), 0, 60), "\\n";
}
` },
  'laravel-collections': { deps: ['illuminate/collections:^12'], main: `<?php
require 'vendor/autoload.php';
$c = collect([['name' => 'Ada', 'dept' => 'eng', 'pay' => 120], ['name' => 'Grace', 'dept' => 'eng', 'pay' => 150], ['name' => 'Linus', 'dept' => 'ops', 'pay' => 90]]);
echo $c->groupBy('dept')->map(fn($g) => $g->sum('pay'))->toJson(), ' ', $c->sortByDesc('pay')->pluck('name')->implode(', '), ' ', $c->avg('pay'), "\n";
echo collect(range(1, 10))->filter(fn($n) => $n % 2)->map(fn($n) => $n ** 2)->chunk(2)->toJson(), ' ', collect(['b' => 2, 'a' => 1])->sortKeys()->keys()->implode(''), ' ', json_encode(Illuminate\\Support\\Arr::dot(['a' => ['b' => ['c' => 1]]])), "\n";
echo Illuminate\\Support\\LazyCollection::times(PHP_INT_MAX)->map(fn($n) => $n * 3)->filter(fn($n) => $n % 2 == 0)->take(4)->implode(','), "\n";
` },
};
