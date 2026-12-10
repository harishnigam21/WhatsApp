# WhatsApp Web Chat Project

## Description

Built a real-time web messaging app for desktop and mobile browsers with one-to-one voice calls, read receipts, file sharing, and Google Contacts import. Implemented call recovery for brief connection interruptions and browser-side caching for shared media.
 
## Tech Stack

Next.js, React, TypeScript, Tailwind CSS, Redux Toolkit, Node.js, Express, MongoDB, Mongoose, Redis, Socket.IO, WebRTC, Cloudinary, IndexedDB, Firebase Authentication, and Google People API.

## What you can do

- **Chat in real time.** Send messages and emojis, see when messages have been read, and spot unread conversations at a glance. You can also see when a contact is online or was last active.
- **Make voice calls.** Start a call from a conversation and revisit recent and missed calls in your call history.
- **Share photos and files.** Send attachments in a conversation, open photos in a full-screen preview, and download shared files.
- **Organize messages.** Star messages you want to find later, forward them to another conversation, or select several to delete at once.
- **Find and manage contacts.** Search for people, send and respond to connection requests, or import contacts from a contact file or Google Contacts.
- **Make your profile your own.** Add a profile photo, banner, and bio. You can also block or report contacts from their contact info.

## How I built it

- **Interface and state.** I built the interface with Next.js, React, TypeScript, and Tailwind CSS. Redux Toolkit keeps chat, contacts, and call state in sync across screens as updates arrive.
- **Backend and data.** I used Node.js and Express for the API and MongoDB with Mongoose to store users, messages, and call history. MongoDB aggregation helps assemble pages of conversation history. Redis caches user data and rate-limits verification code requests and contact lookups.
- **Live updates.** Socket.IO delivers new messages, read receipts, and presence changes as they happen. The chat interface updates as these events arrive.
- **Voice calls.** WebRTC carries the audio between browsers, and Socket.IO coordinates call setup. The app uses STUN and TURN to establish connections across different networks and attempts to recover active calls after a brief connection loss.
- **File sharing.** The backend signs upload requests so the browser can send attachments directly to Cloudinary. IndexedDB caches media in the browser to avoid downloading the same files repeatedly.
- **Sign-in and contact import.** Firebase handles phone verification, and JWTs authenticate app sessions. The Google People API lets users import names and phone numbers from Google Contacts after granting access.
