"""Verify the complete static origin through Caddy, with SNI and a trusted CA."""
import http.client
import json
from pathlib import Path
import ssl
import sys
import xml.etree.ElementTree as ET

HOST = "ndverse.net"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def verify(site, ca=None):
    tls = ssl.create_default_context(cafile=ca)
    offset = 18000 if ca else 0

    def request(path, status=200, host=HOST, secure=True):
        port = (443 if secure else 80) + offset
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            conn.connect()
            if secure:
                conn.sock = tls.wrap_socket(conn.sock, server_hostname=host)
            conn.request("GET", path, headers={"Host": host, "Connection": "close"})
            result = conn.getresponse()
            require(result.status == status, (host, path, result.status))
            if status == 308:
                require(result.getheader("Location") == "https://" + HOST + path, "redirect")
            if status == 200:
                require(result.getheader("Content-Security-Policy"), "missing policy")
            return result.read()
        finally:
            conn.close()

    for host in (HOST, "www." + HOST):
        request("/a?q=42", 308, host, False)
    request("/a?q=42", 308, "www." + HOST)
    for path in ("/api/v1", "/.env", "/ndv-public/current.json", "/private", "/.git/config"):
        request(path, 404)
    # Refresh must serve the shell on client routes only. Test through Caddy
    # so a missing edge upgrade cannot silently pass the file inventory.
    shell = request("/")
    require(b'<base href="/">' in shell, "missing root base for nested routes")
    for path in ("/gallery?theme=celestial", "/desktop", "/collections", "/saved",
                 "/work/example", "/preview/example", "/avatar/example?preview=1"):
        require(request(path) == shell, ("missing app route", path))
    for path in ("/assets/missing.js", "/api/gallery", "/work/example.js",
                 "/avatar/example/extra", "/private/gallery"):
        request(path, 404)
    revision = json.loads(request("/revision.json"))["revision"]
    require(revision == site.resolve().name, "unexpected revision")
    count = 0
    for entry in site.rglob("*"):
        if entry.is_file():
            require(request("/" + str(entry.relative_to(site))) == entry.read_bytes(), str(entry))
            count += 1
    urls = list(ET.fromstring(request("/sitemap.xml")).iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc"))
    require(urls and count, "empty gallery")
    for node in urls:
        url = node.text
        require(url.startswith("https://" + HOST + "/"), url)
        require(('rel="canonical" href="' + url + '"').encode() in
                request(url.removeprefix("https://" + HOST)), url)
    print("Verified", revision, count, "files and", len(urls), "canonical URLs")


if __name__ == "__main__":
    mode, = sys.argv[1:]
    require(mode in ("probe", "live"), "choose probe or live")
    ca = "/var/lib/ndv-tls/probe/data/caddy/pki/authorities/local/root.crt"
    verify(Path("/var/lib/ndv-public/current"), ca if mode == "probe" else None)
