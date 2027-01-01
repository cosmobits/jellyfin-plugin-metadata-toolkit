#!/usr/bin/env python3
"""Run smoke.cjs against an isolated, loopback-only Jellyfin 12.4 and synthetic movies."""

import argparse
import json
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import zipfile

TITLES = ["Summer_ A001", "Example.movie.v2", "Night Shift (2024)", "Native reset", "Unselected",
          "[RiverStudio] The Journey. Sam & Kim (2012-09-13) 720p", "A Film - Example Studio - 03042012"]


def wait_for(action, description):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if result := action():
            return result
        time.sleep(0.25)
    raise TimeoutError(description)


def fixtures(root, ffmpeg):
    video = root / "sample.mkv"
    for name, color in (("sample.mkv", "black"), ("poster.jpg", "blue"),
                        ("backdrop.jpg", "green"), ("backdrop1.jpg", "yellow")):
        options = ["-c:v", "mpeg4"] if name == video.name else ["-frames:v", "1"]
        subprocess.run([ffmpeg, "-v", "error", "-f", "lavfi", "-i",
                        f"color=c={color}:size=128x96:duration=1:rate=1", *options, root / name], check=True)
    library = root / "Movies"
    for title in TITLES:
        movie = library / title
        movie.mkdir(parents=True)
        shutil.copyfile(video, movie / (title + ".mkv"))
        for image in root.glob("*.jpg"):
            shutil.copyfile(image, movie / image.name)
    return library


def check(process, url, library):
    password = secrets.token_urlsafe(24)
    auth = 'MediaBrowser Client="Toolkit", Device="Smoke", DeviceId="mtk-smoke", Version="1"'

    def request(path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = Request(url + path, data=data, headers={"Authorization": auth, "Content-Type": "application/json"})
        with urlopen(req, timeout=20) as response:
            return json.loads(response.read() or "null")

    def ready():
        if process.poll() is not None:
            raise RuntimeError("Jellyfin exited during startup")
        try:
            return request("/System/Info/Public")
        except (URLError, TimeoutError):
            return None

    info = wait_for(ready, "Server start")
    assert info["Version"] == "12.4.0", info["Version"]
    request("/Startup/User")
    request("/Startup/User", {"Name": "tester", "Password": password})
    request("/Startup/Complete", {})
    login = request("/Users/AuthenticateByName", {"Username": "tester", "Pw": password})
    auth += f', Token="{login["AccessToken"]}"'
    assert any(p["Name"] == "Metadata Toolkit" and p["Status"] == "Active" for p in request("/Plugins"))
    params = urlencode(dict(name="Movies", collectionType="movies", paths=str(library), refreshLibrary="false"))
    request("/Library/VirtualFolders?" + params, {"LibraryOptions": {
        "EnableRealtimeMonitor": False, "TypeOptions": [{"Type": "Movie", "MetadataFetchers": [],
            "MetadataFetcherOrder": [], "ImageFetchers": [], "ImageFetcherOrder": []}]}})
    request("/Library/Refresh", {})

    def scanned():
        data = request("/Items?Recursive=true&IncludeItemTypes=Movie&Fields=Path")
        items = {Path(i["Path"]).stem: i["Id"] for i in data["Items"]}
        if items.keys() == set(TITLES) and all(len(request(f"/Items/{i}/Images")) == 3 for i in items.values()):
            return items

    items = wait_for(scanned, "Movies with a poster and two backdrops")
    for index, stem in enumerate(TITLES):
        path = "/Items/" + items[stem]
        movie = request(path)
        request(path, dict(movie, Name=f"Original {index}", OriginalTitle="Original", ForcedSortName=f"Sort {index}",
                           Overview="Plot", ProductionYear=2001, LockData=True, LockedFields=["Name"],
                           Tags=["Archived"], Genres=["Short"], Studios=[{"Name": "Example Studio"}],
                           ProviderIds={"Imdb": f"tt000000{index}", "HiddenExample": "preserve"}))
    context = dict(url=url, server=info["Id"], password=password, library=request("/Library/VirtualFolders")[0]["ItemId"],
                   movies=[dict(id=items[t], stem=t) for t in TITLES])
    subprocess.run(["node", Path(__file__).with_suffix(".cjs")], input=json.dumps(context), text=True,
                   check=True, timeout=180)
    assert all((library / name / (name + ".mkv")).is_file() for name in TITLES)


def run(root, args):
    library = fixtures(root, args.ffmpeg)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    config = root / "config"
    config.mkdir()
    (config / "network.xml").write_text(
        f"<NetworkConfiguration><InternalHttpPort>{port}</InternalHttpPort>"
        f"<PublicHttpPort>{port}</PublicHttpPort><EnableRemoteAccess>false</EnableRemoteAccess>"
        "<BaseUrl>/media</BaseUrl><LocalNetworkAddresses><string>127.0.0.1</string></LocalNetworkAddresses>"
        "<AutoDiscovery>false</AutoDiscovery><EnableUPnP>false</EnableUPnP></NetworkConfiguration>")
    version = args.package.stem.rsplit("_", 1)[-1]
    plugin = root / "data" / "plugins" / ("Metadata Toolkit_" + version)
    with zipfile.ZipFile(args.package) as bundle:
        bundle.extract("Jellyfin.Plugin.MetadataToolkit.dll", plugin)
    server = args.server.resolve()
    command = [server, "--datadir", root / "data", "--configdir", config, "--cachedir", root / "cache",
               "--logdir", root / "logs", "--webdir", server.parent / "jellyfin-web",
               "--ffmpeg", args.ffmpeg, "--nonetchange"]
    with (root / "console.log").open("w+") as log:
        process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, cwd=root)
        try:
            check(process, f"http://127.0.0.1:{port}/media", library)
        except Exception:
            log.seek(0)
            print("".join(line for line in log if "PluginManager" in line or "[ERR]" in line)[-1200:])
            raise
        finally:
            process.terminate()
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", type=Path, required=True)
    parser.add_argument("--package", type=Path, required=True)
    parser.add_argument("--ffmpeg", default=shutil.which("ffmpeg"))
    with tempfile.TemporaryDirectory(prefix="mtk-smoke-") as temp:
        run(Path(temp), parser.parse_args())
