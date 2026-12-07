# MovieTicket

A cinema counter and schedule manager built with Flask and SQLite.

**Cashier:** pick a date and show, choose up to 10 seats, sell and print tickets.
**Manager:** add movies, schedule shows with hall clash checks, see bookings, set prices.

## Run it

```
pip install -r requirements.txt
python app.py
```

Open http://localhost:5000. The database is created on first run. Demo logins: `cashier` / `cashier123` and `manager` / `manager123`.

Optional environment variables: `SECRET_KEY`, `CASHIER_PASSWORD`, `MANAGER_PASSWORD`, `CINEMA_DB` (database path). On hosts without a persistent disk, sales reset when the app restarts.

## Credit

Based on a cinema booking project by Gokul Vasudeva, shared on codeastro.com. The original MySQL database is in `DATABASE FILE`.

Live: https://cinema-booking-2-2pqo.onrender.com
