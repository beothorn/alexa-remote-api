# alexa-remote-api
HTTP Api wrapping Apollon77 [alexa-remote2](https://github.com/Apollon77/alexa-remote)

## Run

```
npm install
npm start [path/to/config.json]
```

Optional config file (absolute path), defaults shown:

```json
{ "proxyOwnIp": "localhost", "proxyPort": 3366, "expressPort": 3377 }
```

- Swagger UI with all endpoints: `http://localhost:3377/api-docs`
- Set `ALEXA_DEBUG=1` to log the library output (it includes cookies and tokens, do not share it).

## Login

1. Open `http://localhost:3377/reconnect` (also a link at the top of the Swagger page).
   It forgets the current login, starts the login proxy and redirects you to it.
2. Log in to Amazon there (use an OTP app instead of SMS or email).
3. The login is saved in `~/.alexaRemote/alexa-cookie.txt` (owner-only permissions) and is renewed
   automatically after restarts. If Amazon invalidates it, just open `/reconnect` again.

Until you are logged in, endpoints answer `503`.

## Endpoints

Hand written endpoints are in `src/index.ts`. The remaining calls of alexa-remote2 are defined as a
table in `src/endpoints.ts` (lists, alarms/timers/reminders, do not disturb, device settings,
equalizer, routines, smart home, TuneIn, contacts, conversations, history, bluetooth, ...).
Reads are `GET` with query parameters, changes are `POST`/`PUT`/`DELETE` with a JSON body
(or query for `DELETE`).

### Bluetooth

`getBluetooth`, `connectBluetooth`, `disconnectBluetooth` and `unpairBluetooth` work with devices
that are already paired.

`POST /bluetoothPairingMode` asks a device to enter pairing mode. Alexa has no API call for this,
so it sends the text command `pair bluetooth` as if spoken to the device. The phrase must match the
device language: pass `phrase` in the body or set `ALEXA_BLUETOOTH_PAIRING_PHRASE`. Not verified on
every device model.

## TODO

- Typed response schemas for the generated endpoints
