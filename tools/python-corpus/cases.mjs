// The Python corpus's cases (tools/python-corpus.mjs): well-known PyPI packages, each with a small program that prints
// what it does. `deps` are the other packages it needs, `main` the program (python3 main.py in /app), `norm`
// [regex, replacement] pairs applied to both outputs (times, addresses), `args` python's command line instead of main.py.
export const CASES = {
  requests: { deps: ['urllib3', 'idna', 'certifi', 'charset-normalizer'], main: `
import requests
from requests.adapters import BaseAdapter
from requests.models import Response
import io, json
class Echo(BaseAdapter):
    def send(self, r, **kw):
        a = Response(); a.status_code = 200 if '/ok' in r.url else 404; a.url = r.url; a.request = r; a.encoding = 'utf-8'
        a.headers['Content-Type'] = 'application/json'
        a.raw = io.BytesIO(json.dumps({'method': r.method, 'url': r.url, 'headers': sorted(r.headers.items()), 'body': r.body if isinstance(r.body, str) else (r.body or b'').decode()}).encode()); return a
    def close(self): pass
s = requests.Session(); s.mount('http://', Echo()); s.headers['User-Agent'] = 'corpus'; s.auth = ('ada', 'pw')
r = s.get('http://example.test/ok', params={'q': 'caf\\u00e9 au lait', 'n': [1, 2]}); print(r.status_code, r.json()['url']); print(r.json()['headers'])
print(s.post('http://example.test/ok', json={'a': 1}).json()['body'], s.post('http://example.test/ok', data={'k': 'v w'}).json()['body'])
try: s.get('http://example.test/no').raise_for_status()
except requests.HTTPError as e: print(e)
print(requests.utils.parse_header_links('<http://x/2>; rel="next"'), requests.codes.teapot)
` },
  flask: { deps: ['werkzeug', 'jinja2', 'markupsafe', 'itsdangerous', 'blinker', 'click'], main: `
from flask import Flask, request, jsonify, session, render_template_string, url_for, abort, redirect
app = Flask(__name__); app.secret_key = 'k'
@app.get('/hello/<name>')
def hello(name): return render_template_string('<p>Hello {{ n }}{% for i in range(3) %} {{ loop.index }}{% endfor %}</p>', n=name)
@app.post('/sum')
def total(): return jsonify(total=sum(request.get_json()['n']), args=request.args.to_dict())
@app.get('/count')
def count(): session['c'] = session.get('c', 0) + 1; return str(session['c'])
@app.get('/away')
def away(): return redirect(url_for('hello', name='x y'))
@app.errorhandler(404)
def missing(e): return f'no {request.path}', 404
c = app.test_client()
for r in (c.get('/hello/<b>'), c.post('/sum?a=1', json={'n': [1, 2, 3.5]}), c.get('/count'), c.get('/count'), c.get('/away'), c.get('/zip'), c.put('/count')):
    print(r.status, r.headers.get('Location'), r.content_type, r.get_data(as_text=True).strip().replace('\\n', ' '))
print(sorted(str(r) for r in app.url_map.iter_rules()))
` },
  jinja2: { deps: ['markupsafe'], main: `
from jinja2 import Environment, DictLoader, StrictUndefined, UndefinedError, TemplateSyntaxError
e = Environment(loader=DictLoader({
  'base': '<h1>{% block title %}{% endblock %}</h1>{% block body %}{% endblock %}',
  'page': '{% extends "base" %}{% block title %}{{ t|upper }}{% endblock %}{% block body %}{% for i in items if i.price > 1 %}{{ loop.index }}. {{ i.name }} {{ "%.2f"|format(i.price) }}{{ ", " if not loop.last }}{% else %}none{% endfor %} total {{ items|sum(attribute="price") }}{% endblock %}',
  'm': '{% macro f(x, y=2) %}[{{ x }}-{{ y }}]{% endmacro %}{{ f(1) }}{{ f(3, y=4) }}{% set ns = namespace(n=0) %}{% for i in range(5) %}{% set ns.n = ns.n + i %}{% endfor %}{{ ns.n }}'}), autoescape=True, undefined=StrictUndefined)
print(e.get_template('page').render(t='shop', items=[{'name': 'Tea <green>', 'price': 3.5}, {'name': 'Cake', 'price': 12}, {'name': 'x', 'price': 1}]))
print(e.get_template('m').render()); e.filters['rev'] = lambda s: s[::-1]; print(e.from_string('{{ "abc"|rev }} {{ [3,1,2]|sort|join("-") }} {{ {"b":1,"a":2}|dictsort }}').render())
try: e.from_string('{{ nope }}').render()
except UndefinedError as x: print(x)
try: e.from_string('{% if %}')
except TemplateSyntaxError as x: print(x.message, x.lineno)
` },
  click: { deps: [], main: `
import click
from click.testing import CliRunner
@click.group()
@click.version_option('1.2', prog_name='demo')
def cli(): 'A demo.'
@cli.command()
@click.argument('who')
@click.option('--times', '-t', default=1, show_default=True, type=click.IntRange(1, 5), help='How many.')
@click.option('--shout/--no-shout', default=False)
def greet(who, times, shout):
    'Greet WHO.'
    for _ in range(times): click.echo(click.style(f'Hello {who}'.upper() if shout else f'Hello {who}', fg='green'))
@cli.command()
@click.option('--name', prompt=True)
@click.argument('f', type=click.File('w'))
def save(name, f): f.write(name); click.echo('saved')
r = CliRunner()
for a, k in ((['--help'], {}), (['greet', '--help'], {}), (['greet', 'ada', '-t', '2', '--shout'], {}), (['greet', 'x', '-t', '9'], {}), (['nope'], {}), (['--version'], {}), (['save', '-'], {'input': 'bob\\n'})):
    x = r.invoke(cli, a, **k); print(x.exit_code, x.output)
` },
  rich: { deps: ['pygments', 'markdown-it-py', 'mdurl'], main: `
from rich.console import Console
from rich.table import Table
from rich.tree import Tree
from rich.panel import Panel
from rich.markdown import Markdown
from rich.syntax import Syntax
from rich.pretty import Pretty
c = Console(width=70, force_terminal=True, color_system='truecolor', legacy_windows=False)
t = Table(title='Movies'); t.add_column('Year', justify='right', style='cyan'); t.add_column('Title'); t.add_row('1977', 'Star Wars'); t.add_row('2001', '[bold]\\u65e5\\u672c\\u8a9e[/]'); c.print(t)
tr = Tree('root'); tr.add('a').add('b'); tr.add('[red]c'); c.print(tr); c.print(Panel('Hello [b]World[/b]', title='p'))
c.print(Markdown('# Title\\n\\n* one\\n* two **bold**\\n\\n\`\`\`python\\nprint(1)\\n\`\`\`')); c.print(Syntax('def f(x):\\n    return x + 1', 'python', line_numbers=True)); c.print(Pretty({'a': list(range(30)), 'b': {'c': None}}))
` },
  pygments: { deps: [], main: `
from pygments import highlight, lex
from pygments.lexers import PythonLexer, get_lexer_by_name, guess_lexer, get_all_lexers
from pygments.formatters import HtmlFormatter, TerminalFormatter, get_formatter_by_name
code = 'import os\\nclass A(B):\\n    """doc"""\\n    x = f"{1 + 2:>3}"  # c\\n    async def f(self): return [i ** 2 for i in range(0x10)]\\n'
print(highlight(code, PythonLexer(), HtmlFormatter(linenos=True))); print(highlight(code, PythonLexer(), TerminalFormatter()))
print([(str(t), v) for t, v in lex('{"a": [1, true]}', get_lexer_by_name('json'))]); print(highlight('int main(void) { return 0; } /* c */', get_lexer_by_name('c'), get_formatter_by_name('latex')))
print(len(list(get_all_lexers())), guess_lexer('#!/bin/sh\\necho hi').name, len(HtmlFormatter(style='monokai').get_style_defs('.h')))
` },
  pyyaml: { deps: [], main: `
import yaml, datetime
d = yaml.safe_load('''
name: demo
version: 1.2
tags: [a, b]
base: &b {x: 1, y: ~}
nested:
  <<: *b
  on: true
  date: 2024-05-01
  text: |
    line one
    line two
  folded: >
    a
    b
  big: 0x1F
''')
print(d); print(yaml.safe_dump(d, sort_keys=False, allow_unicode=True)); print(yaml.dump({'t': (1, 2), 's': 'yes', 'n': '1', 'u': '\\u00e9'}, default_flow_style=True))
print(list(yaml.safe_load_all('a: 1\\n---\\n- b\\n')))
try: yaml.safe_load('a: [1, 2')
except yaml.YAMLError as e: print(e)
class P(yaml.YAMLObject): yaml_tag = '!P'; yaml_loader = yaml.SafeLoader
print(yaml.safe_load('!P {x: 3}').x)
` },
  'python-dateutil': { deps: ['six'], main: `
from datetime import datetime
from dateutil import parser, tz, relativedelta as rd, rrule, easter
for s in ('Thu Sep 25 10:36:28 2003', '2003-09-25T10:49:41.5-03:00', '10 Sept 2003 3pm', '20030925T1049', '1/2/03'): print(parser.parse(s, default=datetime(2000, 1, 1)))
print(parser.isoparse('2024-W10-3'), datetime(2024, 1, 31) + rd.relativedelta(months=+1), rd.relativedelta(datetime(2026, 12, 23), datetime(1995, 2, 14)), easter.easter(2027))
print([d.date().isoformat() for d in rrule.rrule(rrule.MONTHLY, count=5, byweekday=rrule.FR(-1), dtstart=datetime(2026, 1, 1))]); print(rrule.rrulestr('DTSTART:20260101T090000\\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=3')[2])
z = tz.tzstr('EST5EDT'); print(datetime(2026, 7, 1, 12, tzinfo=z).astimezone(tz.UTC), datetime(2026, 1, 1, 12, tzinfo=z).utcoffset())
` },
  attrs: { deps: [], main: `
import attr
from attrs import define, field, frozen, asdict, evolve, validators, Factory, make_class, fields, converters
@define
class P:
    x: int = field(validator=validators.instance_of(int)); y: float = field(default=0.0, converter=float); tags: list = Factory(list)
@frozen(order=True)
class V: a: int; b: str = 'z'
p = P(1, '2.5'); print(p, asdict(p), evolve(p, x=9), P(1) == P(1), [f.name for f in fields(P)]); print(sorted([V(2), V(1, 'b'), V(1, 'a')]), hash(V(1)) == hash(V(1)))
for f in (lambda: P('no'), lambda: setattr(V(1), 'a', 2), lambda: P(1).__setattr__('zz', 1)):
    try: f()
    except Exception as e: print(type(e).__name__, str(e)[:60])
print(make_class('C', ['q'])(3)); print(attr.__version__)
` },
  sqlalchemy: { deps: ['typing-extensions'], main: `
from sqlalchemy import create_engine, ForeignKey, select, func, String, text, inspect
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, Session, selectinload
from sqlalchemy.exc import IntegrityError
class Base(DeclarativeBase): pass
class User(Base):
    __tablename__ = 'user'; id: Mapped[int] = mapped_column(primary_key=True); name: Mapped[str] = mapped_column(String(30), unique=True); posts: Mapped[list['Post']] = relationship(back_populates='user', cascade='all, delete-orphan')
class Post(Base):
    __tablename__ = 'post'; id: Mapped[int] = mapped_column(primary_key=True); title: Mapped[str]; user_id: Mapped[int] = mapped_column(ForeignKey('user.id')); user: Mapped[User] = relationship(back_populates='posts')
e = create_engine('sqlite://'); Base.metadata.create_all(e)
with Session(e) as s:
    s.add_all([User(name='ada', posts=[Post(title='one'), Post(title='two')]), User(name='bob')]); s.commit()
    q = select(User.name, func.count(Post.id)).join(User.posts, isouter=True).group_by(User.name).order_by(User.name); print(q); print(s.execute(q).all())
    print([(u.name, [p.title for p in u.posts]) for u in s.scalars(select(User).options(selectinload(User.posts)).order_by(User.id))])
    s.delete(s.scalars(select(User).filter_by(name='ada')).one()); s.commit(); print(s.scalar(select(func.count()).select_from(Post)))
    s.add(User(name='bob'))
    try: s.commit()
    except IntegrityError as x: print(x.orig); s.rollback()
print(inspect(e).get_columns('post')[1]['name'], e.connect().execute(text('select :a + 1'), {'a': 41}).scalar())
` },
  sympy: { deps: ['mpmath'], main: `
from sympy import *
x, y, n = symbols('x y n'); print(expand((x + y)**4), factor(x**4 - 1), simplify(sin(x)**2 + cos(x)**2)); print(diff(exp(x) * sin(x), x), integrate(1 / (1 + x**2), x), integrate(exp(-x**2), (x, -oo, oo)))
print(solve(x**3 - 6 * x**2 + 11 * x - 6, x), solve([x + y - 3, x - y - 1], [x, y]), limit(sin(x) / x, x, 0), series(cos(x), x, 0, 6), summation(1 / n**2, (n, 1, oo)))
print(Matrix([[1, 2], [3, 4]]).inv(), Matrix([[2, 0], [0, 3]]).eigenvals(), factorint(2**32 + 1), N(pi, 40), latex(Integral(x**2, x)), Rational(1, 3) + Rational(1, 6)); print(pretty(sqrt(x) / (1 + y), use_unicode=True))
` },
  networkx: { deps: [], main: `
import networkx as nx
g = nx.Graph(); g.add_weighted_edges_from([('a', 'b', 4), ('a', 'c', 1), ('c', 'b', 2), ('b', 'd', 5), ('c', 'd', 8)]); print(nx.dijkstra_path(g, 'a', 'd'), nx.dijkstra_path_length(g, 'a', 'd'), sorted(nx.minimum_spanning_tree(g).edges(data='weight')))
print({k: round(v, 6) for k, v in nx.betweenness_centrality(g).items()}); d = nx.DiGraph([(1, 2), (2, 3), (1, 3), (3, 4)]); print(list(nx.topological_sort(d)), nx.ancestors(d, 4), nx.is_directed_acyclic_graph(d))
k = nx.karate_club_graph(); print(k, nx.diameter(k), round(nx.average_clustering(k), 9), [sorted(c)[:4] for c in nx.community.greedy_modularity_communities(k)]); print(nx.maximum_flow_value(nx.DiGraph([('s', 'a', {'capacity': 3}), ('a', 't', {'capacity': 2}), ('s', 't', {'capacity': 1})]), 's', 't'))
print(sorted(nx.gnm_random_graph(8, 10, seed=3).edges()), nx.check_planarity(nx.complete_graph(5))[0]); print('\\n'.join(nx.generate_gml(nx.path_graph(2))))
` },
  beautifulsoup4: { deps: ['soupsieve', 'typing-extensions'], main: `
from bs4 import BeautifulSoup, Comment
s = BeautifulSoup('<html><head><title>T &amp; t</title></head><body><p class="a b">One<br>two</p><ul><li>1<li>2</ul><a href="/x">link</a><!-- c --><p>last', 'html.parser')
print(s.title.string, [p.get_text('|') for p in s.find_all('p')], s.select('p.a, ul > li'), s.a['href'], s.find('p')['class']); print(s.select_one('a[href^="/"]').find_previous('ul').name, s.find_all(string=lambda t: isinstance(t, Comment)))
s.a.wrap(s.new_tag('div', id='w')); s.br.decompose(); s.title.string = 'n < m'; print(s.prettify())
` },
  markdown: { deps: [], main: `
import markdown
print(markdown.markdown('''# Title {#t}

Some *emphasis*, **strong** and \`code\`. [link](http://example.org "x")

1. one
2. two
    * nested

| a | b |
|---|:-:|
| 1 | 2 |

~~~python
x = 1 < 2
~~~

Term
: Definition[^1]

[^1]: Note.
''', extensions=['extra', 'toc', 'sane_lists']))
m = markdown.Markdown(extensions=['meta', 'toc']); print(m.convert('author: ada\\n\\n# A\\n## B'), m.Meta, m.toc)
` },
  httpx: { deps: ['httpcore', 'h11', 'anyio', 'idna', 'certifi', 'typing-extensions'], main: `
import httpx, asyncio, json
def app(r):
    if r.url.path == '/r': return httpx.Response(302, headers={'location': '/ok?from=r'})
    return httpx.Response(200 if r.url.path == '/ok' else 404, json={'m': r.method, 'q': dict(r.url.params), 'b': r.content.decode(), 'c': r.headers.get('cookie')}, headers={'set-cookie': 'a=1'})
with httpx.Client(transport=httpx.MockTransport(app), base_url='http://t.test', follow_redirects=True) as c:
    r = c.get('/r'); print(r.status_code, r.url, r.json(), [str(h.url) for h in r.history]); print(c.post('/ok', data={'x': 'y z'}).json(), c.put('/ok', json=[1]).json())
    try: c.get('/no').raise_for_status()
    except httpx.HTTPStatusError as e: print(str(e).split('\\n')[0])
async def wsgi(scope, receive, send):
    await send({'type': 'http.response.start', 'status': 200, 'headers': [(b'content-type', b'text/plain')]}); await send({'type': 'http.response.body', 'body': scope['path'].encode()})
async def main():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=wsgi), base_url='http://a') as c: print([r.text for r in await asyncio.gather(*(c.get(f'/{i}') for i in range(3)))])
asyncio.run(main())
async def serve(r, w):
    d = await r.readuntil(b'\\r\\n\\r\\n'); w.write(b'HTTP/1.1 200 OK\\r\\ncontent-length: 5\\r\\n\\r\\n' + d.split()[1][:5].ljust(5, b'.')); await w.drain(); w.close()
async def loop():
    s = await asyncio.start_server(serve, '127.0.0.1', 0)
    async with httpx.AsyncClient() as c: print((await c.get('http://127.0.0.1:%d/abcd' % s.sockets[0].getsockname()[1])).text)
    s.close()
asyncio.run(loop())
` },
  pytest: { deps: ['pluggy', 'iniconfig', 'packaging', 'pygments'], files: { 'test_x.py': `
import pytest
@pytest.fixture
def box(tmp_path): (tmp_path / 'f').write_text('hi'); yield tmp_path; print('done')
def test_ok(box): assert (box / 'f').read_text() == 'hi'
@pytest.mark.parametrize('a,b', [(1, 1), (2, 4), (3, 8)])
def test_sq(a, b): assert a * a == b
def test_raises():
    with pytest.raises(ValueError, match='bad'): raise ValueError('bad thing')
@pytest.mark.skip(reason='no')
def test_skip(): pass
@pytest.mark.xfail
def test_xf(): assert [1, 2] == [1, 3]
def test_out(capsys, monkeypatch): monkeypatch.setenv('A', 'b'); print('x'); assert capsys.readouterr().out == 'x\\n'
` }, args: ['-m', 'pytest', '-v', '-p', 'no:cacheprovider', 'test_x.py'], norm: [['in \\d+\\.\\d+s', 'in Ns'], ['=+( .* )=+', '=$1='], ['platform .*', 'platform']] },
  tqdm: { deps: [], main: `
from tqdm import tqdm, trange
import io, re
f = io.StringIO()
for i in tqdm(range(100), file=f, ascii=True, ncols=60, mininterval=0, miniters=25, desc='work', bar_format='{l_bar}{bar}| {n_fmt}/{total_fmt} ['): pass
print([re.sub(r'\\[.*', '', x) for x in f.getvalue().split('\\r') if x]); f = io.StringIO()
with tqdm(total=2048, unit='B', unit_scale=True, unit_divisor=1024, file=f, bar_format='{l_bar}{bar:10}{n_fmt}/{total_fmt}') as t: t.update(1024); t.set_postfix(a=1); t.update(1024)
print(f.getvalue().split('\\r')[-1].strip()); print(tqdm.format_sizeof(123456789), tqdm.format_interval(3725), tqdm.format_meter(5, 10, 2, ncols=40, ascii=True)); print(sum(trange(10, disable=True)))
` },
  tabulate: { deps: [], main: `
from tabulate import tabulate
r = [['Sun', 696000, 1989100000], ['Earth', 6371, 5973.6], ['\\u6708', 1737, 73.5], [None, -1.5, True]]
for f in ('plain', 'grid', 'pipe', 'fancy_grid', 'html', 'latex', 'rst'): print(tabulate(r, headers=['Planet', 'R (km)', 'mass'], tablefmt=f, floatfmt='.2f'))
print(tabulate({'a': [1, 2], 'b': ['x', 'y']}, headers='keys', showindex=True)); print(tabulate([{'k': 1.123456, 'z': 10.1}, {'k': 22.1}], headers='keys'))
` },
  packaging: { deps: [], main: `
from packaging.version import Version, InvalidVersion
from packaging.specifiers import SpecifierSet
from packaging.requirements import Requirement
from packaging.markers import Marker
from packaging.utils import canonicalize_name, parse_wheel_filename
print(sorted(map(Version, ['1.0', '1.0rc1', '1.0.post1', '1.0.dev3', '1!0.1', '1.0a2', '1.10', '1.9'])), Version('1.2.3+local').base_version); s = SpecifierSet('>=1.2,!=1.5.*,<2'); print([v for v in ('1.1', '1.2', '1.5.3', '1.9', '2.0') if v in s], SpecifierSet('~=2.2.1').contains('2.2.9'))
r = Requirement('requests[socks,security]>=2.8.1,<3; python_version < "4" and os_name == "posix"'); print(r.name, sorted(r.extras), r.specifier, r.marker, r.marker.evaluate()); print(Marker('sys_platform == "win32"').evaluate(), canonicalize_name('A_b.C--d'), parse_wheel_filename('pip-24.0-py3-none-any.whl')[:2])
try: Version('x.y')
except InvalidVersion as e: print(e)
` },
  'more-itertools': { deps: [], main: `
import more_itertools as m
print(list(m.chunked(range(7), 3)), list(m.windowed([1, 2, 3, 4], 3)), m.one([5]), list(m.flatten([[1], [2, 3]])), list(m.unique_everseen('AAAbBCc', key=str.lower)), m.first([], 'd')); p = m.peekable(iter([1, 2, 3])); print(p.peek(), list(p), list(m.partition(lambda x: x % 2, range(6))[1]))
print(list(m.interleave_longest([1, 2, 3], 'ab')), list(m.split_at('abcdcba', lambda x: x == 'b')), dict(m.map_reduce('abbccc', lambda x: x, lambda x: 1, sum)), list(m.distinct_permutations('aab')), list(m.sliding_window(range(5), 2)), m.nth_permutation(range(10), 4, 1234), list(m.run_length.encode('aabccc')), list(m.sieve(30)), m.set_partitions([1, 2, 3], 2).__next__())
` },
  django: { deps: ['asgiref', 'sqlparse'], main: `
import django
from django.conf import settings
settings.configure(DEBUG=True, SECRET_KEY='k', ROOT_URLCONF='__main__', ALLOWED_HOSTS=['*'], INSTALLED_APPS=['django.contrib.contenttypes', 'django.contrib.auth'], DATABASES={'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': ':memory:'}}, TEMPLATES=[{'BACKEND': 'django.template.backends.django.DjangoTemplates'}], DEFAULT_AUTO_FIELD='django.db.models.BigAutoField', USE_TZ=True)
django.setup()
from django.http import HttpResponse, JsonResponse
from django.urls import path, reverse
from django.template import engines
from django import forms
def hello(q, name): return HttpResponse(engines['django'].from_string('<p>{{ n|title }} {{ v|floatformat:2 }} {% if v > 1 %}big{% endif %}{% for x in l %} {{ forloop.counter }}:{{ x }}{% endfor %}</p>').render({'n': name, 'v': 3.14159, 'l': 'ab'}))
def users(q): from django.contrib.auth.models import User; return JsonResponse({'u': list(User.objects.filter(username__startswith='a').values('username', 'email'))})
urlpatterns = [path('hi/<str:name>/', hello, name='hi'), path('users/', users)]
from django.core.management import call_command
call_command('migrate', verbosity=0)
from django.contrib.auth.models import User, Group
u = User(username='ada', email='a@x.test'); u.save(); User(username='bob').save(); g = Group.objects.create(name='g'); u.groups.add(g)
print(User.objects.filter(groups__name='g').query); print(User.objects.count(), list(g.user_set.values_list('username', flat=True)))
from django.test import Client
c = Client(); r = c.get('/hi/ada%20l/'); print(r.status_code, r.content.decode(), reverse('hi', args=['z'])); print(c.get('/users/').json(), c.get('/none').status_code)
class F(forms.Form): n = forms.IntegerField(min_value=3); e = forms.EmailField()
f = F({'n': '1', 'e': 'nope'}); print(f.is_valid(), f.errors.as_json()); print(F({'n': '4', 'e': 'a@b.co'}).is_valid(), F().as_p())
u.set_password('pw'); print(u.check_password('pw'), u.check_password('no'))
` },
  bottle: { deps: [], main: `
import bottle, io
from bottle import Bottle, request, response, template, abort, SimpleTemplate
app = Bottle()
@app.get('/hi/<name:re:[a-z]+>')
def hi(name): response.set_header('X-A', 'b'); return template('<b>{{n}}</b>\\n% for i in range(2):\\n i={{i}}\\n% end', n=name + '<')
@app.post('/form')
def form(): return {'got': request.forms.get('a'), 'q': dict(request.query)}
@app.get('/no')
def no(): abort(403, 'closed')
def call(m, p, body=b'', q=''):
    out = []; env = {'REQUEST_METHOD': m, 'PATH_INFO': p, 'QUERY_STRING': q, 'wsgi.input': io.BytesIO(body), 'CONTENT_LENGTH': str(len(body)), 'CONTENT_TYPE': 'application/x-www-form-urlencoded', 'SERVER_NAME': 'x', 'SERVER_PORT': '80', 'wsgi.url_scheme': 'http', 'wsgi.errors': io.StringIO(), 'SERVER_PROTOCOL': 'HTTP/1.1'}
    b = b''.join(app(env, lambda s, h, e=None: out.extend([s, sorted(h)]))); print(out, b.decode()[:300])
call('GET', '/hi/ada'); call('POST', '/form', b'a=1%202', 'z=9'); call('GET', '/no'); call('GET', '/zip'); call('PUT', '/form'); print(SimpleTemplate('{{!x}} {{x}}').render(x='<'))
` },
  lark: { deps: [], main: `
from lark import Lark, Transformer, v_args, UnexpectedInput
g = '''?start: sum
?sum: product | sum "+" product -> add | sum "-" product -> sub
?product: atom | product "*" atom -> mul | product "/" atom -> div
?atom: NUMBER -> number | "-" atom -> neg | NAME -> var | "(" sum ")"
%import common.CNAME -> NAME
%import common.NUMBER
%import common.WS_INLINE
%ignore WS_INLINE'''
@v_args(inline=True)
class Calc(Transformer):
    from operator import add, sub, mul, truediv as div, neg
    number = float
    def var(self, n): return {'x': 7}[n]
print(Lark(g, parser='lalr', transformer=Calc()).parse('1 + 2 * (x - 3) / -4')); print(Lark(g).parse('1+x*2').pretty())
try: Lark(g, parser='lalr').parse('1 + * 2')
except UnexpectedInput as e: print(type(e).__name__, e.line, e.column, sorted(e.accepts or e.expected)); print(e.get_context('1 + * 2'))
j = Lark(r'''?value: dict | list | ESCAPED_STRING -> s | SIGNED_NUMBER -> n
list: "[" [value ("," value)*] "]"
dict: "{" [pair ("," pair)*] "}"
pair: ESCAPED_STRING ":" value
%import common (ESCAPED_STRING, SIGNED_NUMBER, WS)
%ignore WS''', start='value', parser='lalr'); print(j.parse('{"a": [1, -2.5e3, "x"], "b": {}}'))
` },
  pyparsing: { deps: [], main: `
import pyparsing as pp
i = pp.common.number; e = pp.infix_notation(i, [('-', 1, pp.OpAssoc.RIGHT), (pp.one_of('* /'), 2, pp.OpAssoc.LEFT), (pp.one_of('+ -'), 2, pp.OpAssoc.LEFT)]); print(e.parse_string('1 + 2 * (3 - 4.5) / -6').as_list())
k = pp.Word(pp.alphas)('key') + pp.Suppress('=') + (pp.QuotedString('"') | pp.Word(pp.nums).set_parse_action(lambda t: int(t[0])))('value'); print([m.as_dict() for m in pp.OneOrMore(pp.Group(k)).parse_string('a = 1 b="two words" c=3')]); print(k.search_string('zz x=5 ;; y="q"').as_list(), k)
try: k.parse_string('a : 1')
except pp.ParseException as x: print(x); print(x.explain(depth=0))
print(pp.nested_expr('{', '}').parse_string('{a {b c} d}').as_list(), pp.DelimitedList(pp.common.ipv4_address).parse_string('10.0.0.1, 1.2.3.4').as_list(), pp.common.iso8601_date.parse_string('2026-12-23')[0])
` },
  docutils: { deps: [], main: `
from docutils.core import publish_parts, publish_string, publish_doctree
s = '''Title
=====

Some *emphasis*, **strong**, \`\`code\`\` and a link_.

.. _link: http://example.org

* one
* two

  1. nested

+---+-----+
| a | b   |
+===+=====+
| 1 | 2   |
+---+-----+

.. note:: Careful.

.. math:: x^2

Term
  Definition [#f]_

.. [#f] Foot.
'''
print(publish_parts(s, writer='html5', settings_overrides={'initial_header_level': 2})['html_body']); print(publish_doctree(s).pformat()); print(publish_string(s, writer='latex', settings_overrides={'output_encoding': 'unicode'})[-900:]); print(publish_string('bad \`x', writer='pseudoxml', settings_overrides={'report_level': 5, 'output_encoding': 'unicode'}))
` },
};
