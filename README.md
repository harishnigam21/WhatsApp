# 🚀 WhatsApp – Real-Time Chat Application

![React](https://img.shields.io/badge/Frontend-React-blue)
![Node.js](https://img.shields.io/badge/Backend-Node.js-green)
![MongoDB](https://img.shields.io/badge/Database-MongoDB-darkgreen)
![Socket.io](https://img.shields.io/badge/Realtime-Socket.io-black)
![License](https://img.shields.io/badge/License-MIT-orange)

---

## 📌 Overview

**WhatsApp** is a full-stack real-time chat application built with a focus on performance, scalability, and modern UI/UX.

It goes beyond basic messaging by implementing:
- ⚡ Real-time communication
- 🧠 Smart message grouping & aggregation
- 🖼️ Media optimization with caching
- 👥 Social interaction system (follow/request)
- 🎯 Advanced state & performance optimizations

---

## ✨ Features

### 💬 Real-Time Chat
- Socket.io powered messaging
- Live updates for:
  - Messages
  - Seen status
  - Message deletion
- Online/offline tracking with last seen

---

### 🧠 Smart Message System
- Messages grouped by:
  - **Year → Date → Messages**
- Aggregation pipeline for:
  - Last message
  - Unread counts
- Efficient seen/unseen tracking

---

### 🗑️ Message Deletion System
- Delete messages for:
  - Sender
  - Receiver
- Real-time sync using sockets
- Multi-message selection support

---

### 🖼️ Media Handling & Optimization
- Cloudinary integration for uploads
- IndexedDB caching:
  - Stores viewed media locally
  - Reduces redundant API calls
- Thumbnail-based loading
- On-demand high-quality download
- Fullscreen preview support

---

### 👥 Social Features
- Follow / Unfollow users
- Send / Accept / Reject requests
- Real-time notifications via sockets
- Dynamic UI updates using Redux

---

### 👤 Profile Management
- Update:
  - Profile picture
  - Banner
  - Bio
- Image validation (size/type)
- Cloudinary-based storage

---

### 🔍 Search & Filtering
- Search users dynamically
- Filter chat/contact list
- Optimized rendering

---

### 🎨 Modern UI/UX
- Fully responsive (mobile + desktop)
- Emoji picker integration 😊
- Animated request panels
- Clean chat interface:
  - Date separators
  - Seen indicators
  - Message grouping

---

### ⚡ Performance Optimizations
- IndexedDB media caching
- MongoDB aggregation pipelines
- Reduced API calls
- Optimized Redux state updates
- Cursor-based cleanup for old media

---

### 🌐 Network & Error Handling
- No-internet detection UI
- JWT-based authentication
- Token refresh handling
- Robust API error management

---

### 🎆 Advanced UI Effects
- 3D Particle background using Three.js
- Smooth transitions & animations

---

## 🏗️ Tech Stack

### Frontend
- React.js
- Redux Toolkit
- Socket.io-client
- IndexedDB
- React Three Fiber (Three.js)

### Backend
- Node.js
- Express.js
- MongoDB (Mongoose)
- Socket.io

### Cloud & Tools
- Cloudinary (media storage)
- JWT Authentication

---

## ⚙️ Key Technical Highlights

### 🔹 MongoDB Aggregation
Efficient queries for:
- Grouping messages
- Fetching last message & unread counts

---

### 🔹 Media Caching Strategy
- Store media in IndexedDB
- Avoid repeated Cloudinary requests
- Auto cleanup of expired media

---

### 🔹 Real-Time Architecture
- Event-based socket system
- User-specific socket mapping
- Instant UI updates

---

### 🔹 Scalable State Management
- Modular Redux slices
- Optimized updates
- Prevent unnecessary re-renders

---

## 📈 Project Evolution

This project evolved through multiple phases:

1. Basic chat functionality  
2. UI/UX improvements  
3. Social interaction system  
4. Message optimization (grouping + aggregation)  
5. Media handling & caching  
6. Advanced real-time features & deletion system  

---

## 🧪 Challenges Solved

- Handling large chat datasets efficiently  
- Reducing media load & API usage  
- Syncing real-time events across users  
- Managing complex UI state  
- Designing scalable backend queries  

---

## Google Contacts import

On Chrome, open **Add Contact → Import contacts → Import from Google Contacts**. Choose a Google account and grant read-only access. The app reads contact names and phone numbers and imports them through the existing vCard flow.

Enable the Google People API and create a Google OAuth client with application type **Web application**. Add the app's frontend origins to the client's **Authorized JavaScript origins** and configure the consent screen for `https://www.googleapis.com/auth/contacts.readonly`. For a consent screen in testing mode, add the Google accounts that will test the import. Set `NEXT_PUBLIC_GOOGLE_CONTACTS_CLIENT_ID` in the frontend environment before building or starting Next.js. This flow uses the public client ID. [Google People API setup](https://developers.google.com/people/quickstart/js)

For local development, add `http://localhost:3000` as an authorized origin if that is where Next.js runs. Copy the client ID ending in `.apps.googleusercontent.com` into `frontend/.env.local`, then restart Next.js. The Google API key and OAuth client secret are separate credentials. [Google OAuth client setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid)

Use the deployed frontend’s `/login`, `/privacy`, and `/terms` URLs for the OAuth app homepage, Privacy Policy, and Terms of Service. Set `NEXT_PUBLIC_SUPPORT_EMAIL` in the frontend deployment to a monitored address for privacy, deletion, and terms questions. [Google verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)

## Socket.IO security and call reliability

Set these on the backend. The frontend still connects through its existing
Socket.IO URL and uses the existing JWT cookie.

| Variable | Policy |
| --- | --- |
| `SOCKET_IO_ALLOWED_ORIGINS` | Comma-separated exact browser origins with scheme, hostname, and non-default port. For example, `https://chat.example.com,http://localhost:3000`. No wildcard or path. Falls back to `FRONTEND_HOST`. Without either setting, development allows the two loopback origins on port 3000 and production rejects the configuration. |
| `SOCKET_IO_PUBLIC_ORIGIN` | Optional, for a trusted reverse proxy serving same-origin polling at an allowlisted origin. The proxy must preserve the public Host including any non-default port, overwrite `X-Forwarded-Proto` with the actual scheme, and prevent direct access to the backend. Omit for cross-origin clients or same-origin traffic directly terminated by Node. |
| `SOCKET_IO_MAX_PAYLOAD_BYTES` | Incoming Engine.IO message ceiling. Defaults to 4 MiB. May be overridden with an integer from 131,072 to 209,715,200 bytes after checking the client and proxy limits. |

Engine.IO checks the origin on polling, direct WebSocket handshakes, and
upgrades. A present Origin must match exactly. An originless WebSocket is
rejected. Originless polling requires browser `Sec-Fetch-Site: same-origin`
and a matching trusted Host and scheme. With `SOCKET_IO_PUBLIC_ORIGIN`, the
scheme is taken from the trusted proxy's overwritten header. Missing fetch
metadata or mismatched proxy headers cause rejection. This check complements
JWT authentication. Native clients must supply an allowlisted Origin, and
browser fetch metadata is not a substitute for verifying the JWT.

For Nginx, forward the client's Origin and Sec-Fetch-Site unchanged. Route
`/socket.io/` for both polling and WebSockets, preserve the public Host
(for example, `proxy_set_header Host $http_host`), and forward Upgrade and
Connection with HTTP/1.1. For the explicit proxy mode above, use
`proxy_set_header X-Forwarded-Proto $scheme` at the TLS terminator. Keep
`proxy_read_timeout` above the 145-second heartbeat sum, for example 180s.
Align the request body ceiling with the Engine.IO cap for polling and size
other HTTP upload locations independently. No deployed proxy was inspected
or modified. [Socket.IO reverse proxy guide](https://socket.io/docs/v4/reverse-proxy/)

#### Call budgets

Budgets are per authenticated user across sockets and tabs. They use fixed
windows measured from the first event in each category. Expired entries are
swept lazily at most once per second while traffic is active. The map has a
20,000-bucket cap. A new bucket at capacity is rejected until space is available.

| Event | Budget | Reason |
| --- | --- | --- |
| `call:initiate` | 12 per 30 seconds | Allows repeated manual attempts while limiting ringing fan-out. |
| `call:accept` | 16 per 20 seconds | Allows same-tab confirmation retries and several ringing devices. |
| `call:recover` | 24 per 25 seconds | Leaves room for the client's bounded retries and successive interruptions. |
| `call:request-media-recovery` | 10 per 10 seconds | Fits the receiver's retry cadence and limits repeated restart requests. |
| `call:sync-media` | 8 per 10 seconds | Allows periodic replay and reconnect sync while bounding replay fan-out. |
| `call:offer`, `call:answer` | 24 combined per 10 seconds | Allows initial negotiation, bounded retries, and multiple ICE generations. |
| `call:ice-candidate` | 400 per 5 seconds | Allows bursts and retransmissions while retaining the 128 stored candidates per participant limit. |
| `call:end`, `call:cancel`, `call:reject` | Exempt from these budgets | A saturated call or media budget must not block cleanup. Existing authorization and terminal idempotency still apply. |

Initiation and acceptance emit a scoped `call:failed` with reason
`rate_limited`. Recovery and media events with an acknowledgement return
`{ success: false, reason: "rate_limited" }`. Requests without acknowledgement
that exceed the media budget are discarded before replay. These budgets are
in-process application controls. They do not provide a gateway flood limit
or an account-wide limit across independent backend processes.

#### Payload audit

The active inbound socket events are calls, `sendMessage`, `seen`, `seenAll`,
`request-file-payload`, and `upload-file`. Calls carry JSON. SDP is capped at
65,536 characters per description and ICE candidate text at 2,048 characters.
Chat sends text and IDs; the repository has no explicit maximum text length.
Seen events send identifiers. Attachment events send one signing request
or one uploaded asset's metadata, including optional captions. The file bytes
go directly to Cloudinary and the default 10 MiB file limit applies there.
The older frontend uses HTTP FormData, and the active socket handler inventory
contains no binary upload route.

Outbound presence, chat receipts, chat messages, attachment metadata and QR
events are JSON. `addSyncContact` sends a server-to-client contact list. The
source VCF is uploaded over HTTP with a 5 MiB limit, separate from the
incoming Engine.IO limit. No fixed socket maximum for the resulting outbound
contact list is defined. The 4 MiB default is an operational ceiling for
inbound JSON. It can reject unusually large text or metadata, so validate
representative payloads in each deployment before lowering it further.

#### Acceptance and timing

`call:accept` now requires `{ callId, recoveryTokenHash }`. The accepting tab
generates a random 32-byte token in a secure browser context, stores it only
in memory, and sends its SHA-256 hash before the server commits acceptance.
The server stores the hash against the winning receiver binding.
`call:accepted-confirmed` carries no credential. A duplicate request with the
same hash on the winning socket repeats confirmation without repeating
acceptance events. A sibling tab's token cannot recover the call. If the winning
tab disconnects before confirmation, it presents the original token to
`call:recover`. Upgrade the frontend and backend together.

Heartbeat settings remain 25 seconds between pings and 120 seconds for the
pong timeout. Explicit transport closures usually start the per-participant
20-second server grace quickly. Silent loss may take up to roughly the
heartbeat sum to detect, plus grace, and proxy timeouts can shorten detection.
Keep these settings until staging measurements capture slow connections,
backgrounded browsers, and mobile network switches. Consider a shorter pong
timeout only after comparing chat reconnects and false disconnects.

Client-local timers use monotonic elapsed time for a 25-second signaling
window and at most eight recovery attempts. The server uses a separate
monotonic 20-second grace starting at server-observed disconnect. Recovery
acknowledgements and disconnect notifications carry server-relative
`remainingMs`; the browser uses it plus a two-second delivery allowance, with
an overall remote fallback cap of 25 seconds. Absolute timestamps remain
available for display. Server authorization and expiry remain authoritative.
Tab refresh loses the in-memory credential, and suspended tabs may run
timers late when resumed.

For manual verification, sign in through each configured browser origin and
check polling, upgrade, chat, attachment upload, and contact import. Verify
that an unlisted origin and an originless WebSocket are denied. Ring two
receiver tabs, accept in one, and interrupt its transport around acceptance.
Confirm that only the winning tab resumes or that grace expires cleanly.
Repeat with rejection and immediate hang-up. After a real network switch,
confirm both RTP directions advance and verify diagnostics stop on hang-up.

#### Regression commands

Run these from the repository root with the existing dependencies installed.

```powershell
node --test tests/*.test.cjs
node --test tests/socket-wire.test.cjs
.\backend\node_modules\.bin\tsc.cmd --project backend\tsconfig.json --noEmit
.\frontend\node_modules\.bin\tsc.cmd --project frontend\tsconfig.json --noEmit --incremental false
git diff --check
```
