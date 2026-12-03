# Share an Ora room

Use a free Cloudflare Quick Tunnel to give friends on another network a temporary HTTPS address for Ora. Only the host needs `cloudflared`. Guests join from their browser. [Cloudflare Quick Tunnel guide](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## 1. Start Ora

From the repository folder, start Ora in a terminal. If it is already running on port 3000, use that instance.

```sh
node server.mjs
```

Check that [127.0.0.1:3000](http://127.0.0.1:3000) opens Ora on the host computer.

## 2. Install cloudflared

On Ubuntu or Debian with an AMD64 processor, use the official package. For another platform, choose the matching installer from [Cloudflare downloads](https://developers.cloudflare.com/tunnel/downloads/).

```sh
curl -fL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o /tmp/cloudflared.deb \
  && sudo apt install /tmp/cloudflared.deb
```

## 3. Start the HTTPS tunnel

In a second terminal, point the tunnel at Ora.

```sh
cloudflared tunnel --url http://127.0.0.1:3000
```

Open the generated `https://…trycloudflare.com` address in your own browser. Keep the Ora server and the tunnel running throughout the session. A new tunnel gets a new address, so copy a fresh invite if you restart it. [Quick Tunnel limitations](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/#limitations)

## 4. Invite a friend

1. From the HTTPS address, open **Menu**, find **Study rooms**, and choose **Create a room**.
2. Enter your name and a room name. Select **Create room**, then use **Copy invite link** to share the room URL.
3. Your friend opens the invite, enters a display name, and selects **Join**. You can see the participants in **Study rooms**.
4. Close the menu and press **Start** when everyone is ready. The host can pause, resume, skip phases, or stop the cycle. Guests see the same shared timer.

If an invite starts with `localhost` or `127.0.0.1`, open Ora through the tunnel and copy the invite from there. Those local addresses point to the computer opening the link.

## End the session

Use **Leave room** when you are done. Press **Ctrl+C** in the tunnel terminal to close the HTTPS address for everyone. [Quick Tunnel guide](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## Test on one computer or a local network

To check a room on one computer, open the invite in another browser profile and join with a different name. To test from two devices on the same local network, start Ora with `HOST=0.0.0.0 node server.mjs`, then open Ora on both devices using the host computer's LAN address and port 3000.
