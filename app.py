"""MovieTicket: cinema counter and schedule manager (Flask + SQLite).

The database is created and filled with demo data on first run, and a rolling
week of shows is kept topped up so there is always something to book.
"""
import hmac
import os
import secrets
import sqlite3
from datetime import date, datetime, timedelta, timezone
from functools import wraps

from flask import Flask, abort, g, jsonify, render_template, request, session
from werkzeug.exceptions import HTTPException

DB = os.environ.get("CINEMA_DB", os.path.join(os.path.dirname(os.path.abspath(__file__)), "cinema.db"))
MANILA = timezone(timedelta(hours=8))
# Public demo logins. Set the environment variables to replace them.
USERS = {
    "cashier": os.environ.get("CASHIER_PASSWORD", "cashier123"),
    "manager": os.environ.get("MANAGER_PASSWORD", "manager123"),
}
FORMATS = ("2D", "3D", "4DX")
HALLS = {1: (20, 60), 2: (20, 70), 3: (20, 80)}  # hall: (gold seats, standard seats)
GAP = 15  # minutes to clean a hall between shows
MOVIES = [
    ("Last Jeep to Baguio", 112, "Filipino", "2D", 0), ("The Salt Cathedral", 128, "English", "2D 3D", 1),
    ("Orbit of Small Things", 141, "English", "2D 3D 4DX", 2), ("Tita Cora Investigates", 98, "Filipino", "2D", 3),
    ("Monsoon Runner", 119, "English", "2D 4DX", 4),
]
SCHEMA = """
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE movies(id INTEGER PRIMARY KEY, name TEXT NOT NULL, length INTEGER NOT NULL, language TEXT NOT NULL,
  formats TEXT NOT NULL, art INTEGER NOT NULL, starts TEXT NOT NULL, ends TEXT NOT NULL);
CREATE TABLE prices(format TEXT, weekday INTEGER, price INTEGER NOT NULL, PRIMARY KEY(format, weekday));
CREATE TABLE shows(id INTEGER PRIMARY KEY, movie_id INTEGER NOT NULL REFERENCES movies(id), hall INTEGER NOT NULL,
  format TEXT NOT NULL, day TEXT NOT NULL, start INTEGER NOT NULL, UNIQUE(hall, day, start));
CREATE TABLE tickets(id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, show_id INTEGER NOT NULL REFERENCES shows(id),
  seat TEXT NOT NULL, price INTEGER NOT NULL, sold_at TEXT NOT NULL, UNIQUE(show_id, seat));
"""


def today():
    return datetime.now(MANILA).date()


def connect():
    db = sqlite3.connect(DB, timeout=15, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def setup():
    db = connect()
    db.execute("BEGIN IMMEDIATE")  # one worker builds the database, the others wait
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='settings'").fetchone():
        for statement in SCHEMA.split(";"):
            if statement.strip():
                db.execute(statement)
        db.execute("INSERT INTO settings VALUES('secret', ?)", (secrets.token_hex(32),))
        for i, fmt in enumerate(FORMATS):
            for wd in range(7):
                db.execute("INSERT INTO prices VALUES(?,?,?)", (fmt, wd, 280 + i * 120 + (40 if wd >= 4 else 0)))
        for m in MOVIES:
            db.execute("INSERT INTO movies(name,length,language,formats,art,starts,ends) VALUES(?,?,?,?,?,?,?)",
                       (*m, today().isoformat(), "2099-12-31"))
    secret = db.execute("SELECT value FROM settings WHERE key='secret'").fetchone()[0]
    db.execute("COMMIT")
    db.close()
    return secret


app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY") or setup()
if os.environ.get("SECRET_KEY"):
    setup()
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Strict", SESSION_COOKIE_SECURE=bool(os.environ.get("RENDER")))


def db():
    if "db" not in g:
        g.db = connect()
    return g.db


@app.teardown_appcontext
def close(_):
    if "db" in g:
        g.pop("db").close()


def rows(sql, *args):
    return [dict(r) for r in db().execute(sql, args)]


def one(sql, *args):
    r = db().execute(sql, args).fetchone()
    return dict(r) if r else None


def fail(message, code=400):
    abort(code, description=message)


@app.errorhandler(HTTPException)
def as_json(e):
    return jsonify(error=e.description), e.code


def need(*roles):
    def wrap(fn):
        @wraps(fn)
        def inner(*a, **k):
            if session.get("role") not in roles:
                fail("Please sign in again.", 401)
            return fn(*a, **k)
        return inner
    return wrap


def body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        fail("Send JSON.")
    return data


def number(value, low, high, label):
    try:
        n = int(value)
    except (TypeError, ValueError):
        fail(f"{label} must be a number.")
    if not low <= n <= high:
        fail(f"{label} must be between {low} and {high}.")
    return n


def a_date(value, label="Date"):
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        fail(f"{label} is not valid.")


def clash(hall, day, start, length):
    for s in rows("SELECT start, length FROM shows JOIN movies ON movies.id=movie_id WHERE hall=? AND day=?", hall, day):
        if start < s["start"] + s["length"] + GAP and s["start"] < start + length + GAP:
            return True
    return False


def fill_week():
    """Give each of the next seven days a programme once. Days a manager has edited are left alone."""
    for n in range(7):
        d = today() + timedelta(days=n)
        key = "filled:" + d.isoformat()
        if one("SELECT 1 x FROM settings WHERE key=?", key):
            continue
        db().execute("BEGIN IMMEDIATE")
        if not one("SELECT 1 x FROM settings WHERE key=?", key):
            db().execute("INSERT INTO settings VALUES(?, '1')", (key,))
            movies = rows("SELECT * FROM movies WHERE starts<=? AND ends>=? ORDER BY id", d.isoformat(), d.isoformat())
            i = d.toordinal()
            for hall in HALLS if movies else ():
                for start in (11 * 60, 14 * 60, 17 * 60, 20 * 60):
                    m = movies[i % len(movies)]
                    i += 1
                    formats = m["formats"].split()
                    if not clash(hall, d.isoformat(), start, m["length"]):
                        db().execute("INSERT INTO shows(movie_id,hall,format,day,start) VALUES(?,?,?,?,?)",
                                     (m["id"], hall, formats[i % len(formats)], d.isoformat(), start))
        db().execute("COMMIT")


def get_show(show_id):
    s = one("SELECT shows.*, name, length, art FROM shows JOIN movies ON movies.id=movie_id WHERE shows.id=?", show_id)
    if not s:
        fail("That show no longer exists.", 404)
    return s


def price_of(show):
    return one("SELECT price FROM prices WHERE format=? AND weekday=?", show["format"], date.fromisoformat(show["day"]).weekday())["price"]


@app.get("/")
def home():
    return render_template("index.html")


@app.get("/api/me")
def me():
    return jsonify(role=session.get("role"), today=today().isoformat())


@app.post("/api/login")
def login():
    d = body()
    name = str(d.get("username", "")).strip().lower()
    if name not in USERS or not hmac.compare_digest(str(d.get("password", "")).encode(), USERS[name].encode()):
        fail("That username and password do not match.", 401)
    session["role"] = name
    return jsonify(role=name)


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.get("/api/shows")
@need("cashier", "manager")
def list_shows():
    fill_week()
    day = a_date(request.args.get("day")).isoformat()
    out = rows("""SELECT shows.id, movie_id, hall, format, day, start, name, length, language, art,
                  (SELECT COUNT(*) FROM tickets WHERE show_id=shows.id) sold
                  FROM shows JOIN movies ON movies.id=movie_id WHERE day=? ORDER BY name, start""", day)
    now = datetime.now(MANILA)
    for s in out:
        s["seats"] = sum(HALLS[s["hall"]])
        s["over"] = s["day"] < now.date().isoformat() or (s["day"] == now.date().isoformat() and s["start"] + 20 < now.hour * 60 + now.minute)
    return jsonify(out)


@app.get("/api/shows/<int:show_id>")
@need("cashier", "manager")
def show_detail(show_id):
    s = get_show(show_id)
    gold, standard = HALLS[s["hall"]]
    p = price_of(s)
    tickets = rows("SELECT code, seat, price FROM tickets WHERE show_id=? ORDER BY id", show_id)
    s.update(gold=gold, standard=standard, price=p, gold_price=round(p * 1.5), taken=[t["seat"] for t in tickets])
    if session["role"] == "manager":
        s["tickets"] = tickets
    return jsonify(s)


@app.post("/api/shows/<int:show_id>/book")
@need("cashier")
def book(show_id):
    s = get_show(show_id)
    now = datetime.now(MANILA)
    if (s["day"], s["start"] + 20) < (now.date().isoformat(), now.hour * 60 + now.minute):
        fail("This show has already started.")
    seats = body().get("seats")
    if not isinstance(seats, list) or not 1 <= len(seats) <= 10 or len({str(x) for x in seats}) != len(seats):
        fail("Choose between 1 and 10 seats.")
    gold, standard = HALLS[s["hall"]]
    valid = {f"G{i}" for i in range(1, gold + 1)} | {f"S{i}" for i in range(1, standard + 1)}
    if any(str(x) not in valid for x in seats):
        fail("One of those seats does not exist.")
    p, out = price_of(s), []
    db().execute("BEGIN IMMEDIATE")
    try:
        for seat in seats:
            t = dict(code=secrets.token_hex(4).upper(), seat=seat, price=round(p * 1.5) if seat[0] == "G" else p)
            db().execute("INSERT INTO tickets(code,show_id,seat,price,sold_at) VALUES(?,?,?,?,?)",
                         (t["code"], show_id, seat, t["price"], now.isoformat()))
            out.append(t)
        db().execute("COMMIT")
    except sqlite3.IntegrityError:
        db().execute("ROLLBACK")
        fail("Someone just took one of those seats. Pick again.", 409)
    return jsonify(tickets=out, total=sum(t["price"] for t in out))


@app.get("/api/movies")
@need("manager")
def list_movies():
    return jsonify(rows("SELECT * FROM movies WHERE ends>=? ORDER BY name", today().isoformat()))


@app.post("/api/movies")
@need("manager")
def add_movie():
    d = body()
    name, lang = str(d.get("name", "")).strip()[:60], str(d.get("language", "")).strip()[:30]
    if not name or not lang:
        fail("Add a title and a language.")
    picked = d.get("formats") if isinstance(d.get("formats"), list) else []
    formats = [f for f in FORMATS if f in picked]
    if not formats:
        fail("Pick at least one format.")
    length = number(d.get("length"), 30, 300, "Length")
    starts, ends = a_date(d.get("starts"), "First day"), a_date(d.get("ends"), "Last day")
    if ends < starts or ends < today():
        fail("The last day must be today or later, and after the first day.")
    if one("SELECT 1 x FROM movies WHERE name=? COLLATE NOCASE AND ends>=?", name, today().isoformat()):
        fail("That movie is already listed.")
    art = one("SELECT COUNT(*) n FROM movies")["n"] % 6
    db().execute("INSERT INTO movies(name,length,language,formats,art,starts,ends) VALUES(?,?,?,?,?,?,?)",
                 (name, length, lang, " ".join(formats), art, starts.isoformat(), ends.isoformat()))
    return jsonify(ok=True), 201


@app.post("/api/shows")
@need("manager")
def add_show():
    d = body()
    m = one("SELECT * FROM movies WHERE id=?", number(d.get("movie_id"), 1, 2**31, "Movie"))
    day = a_date(d.get("day"))
    if not m:
        fail("Pick a movie.")
    if day < today() or not m["starts"] <= day.isoformat() <= m["ends"]:
        fail("That movie is not showing on this date.")
    fmt = d.get("format")
    if fmt not in m["formats"].split():
        fail("This movie is not available in that format.")
    hall, start = number(d.get("hall"), 1, len(HALLS), "Hall"), number(d.get("start"), 8 * 60, 22 * 60, "Start time")
    db().execute("BEGIN IMMEDIATE")
    if clash(hall, day.isoformat(), start, m["length"]):
        db().execute("ROLLBACK")
        fail(f"Hall {hall} is busy then. Try another hall or time.", 409)
    db().execute("INSERT INTO shows(movie_id,hall,format,day,start) VALUES(?,?,?,?,?)", (m["id"], hall, fmt, day.isoformat(), start))
    db().execute("COMMIT")
    return jsonify(ok=True), 201


@app.delete("/api/shows/<int:show_id>")
@need("manager")
def remove_show(show_id):
    get_show(show_id)
    try:
        db().execute("DELETE FROM shows WHERE id=?", (show_id,))
    except sqlite3.IntegrityError:
        fail("Tickets are already sold for this show.", 409)
    return jsonify(ok=True)


@app.get("/api/prices")
@need("manager")
def list_prices():
    return jsonify(rows("SELECT * FROM prices ORDER BY format, weekday"))


@app.put("/api/prices")
@need("manager")
def set_price():
    d = body()
    n = db().execute("UPDATE prices SET price=? WHERE format=? AND weekday=?",
                     (number(d.get("price"), 1, 5000, "Price"), str(d.get("format")), number(d.get("weekday"), 0, 6, "Day"))).rowcount
    if not n:
        fail("Unknown price.")
    return jsonify(ok=True)


if __name__ == "__main__":
    app.run(port=int(os.environ.get("PORT", 5000)))
