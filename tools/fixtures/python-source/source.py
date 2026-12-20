"""Original, disposable fixture: no third-party catalogue or source code."""
import json
import requests
from Crypto.Cipher import AES
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from base.spider import Spider as Base
from helper import movie


class Spider(Base):
    def init(self, extend=""):
        self.base = json.loads(extend)["base"]
        self.count = 0
        requests._banana_fixture_marker = getattr(requests, "_banana_fixture_marker", 0) + 1
        self._banana_storage.set("fixture", "init", str(int(self._banana_storage.get("fixture", "init") or "0") + 1))

    def homeContent(self, filter):
        self.count += 1
        return {"class": [{"type_id": "film", "type_name": "电影"}], "count": self.count,
                "inits": int(self._banana_storage.get("fixture", "init")), "marker": requests._banana_fixture_marker, "list": [movie(self.base)]}

    def categoryContent(self, tid, pg, filter, extend):
        response = requests.get(self.base + "/catalog.json", timeout=3)
        response.raise_for_status()
        return response.json()

    def searchContent(self, key, quick, pg="1"):
        if key == "loop":
            self._banana_storage.set("fixture", "loop", "entered")
            while True:
                pass
        if key == "explode":
            raise ValueError("https://example.invalid/?private=fixture")
        return {"list": [movie(self.base)]}

    def detailContent(self, ids):
        if not isinstance(ids, list):
            raise ValueError("Detail IDs must remain a list")
        return {"list": [movie(self.base)]}

    def playerContent(self, flag, id, vipFlags):
        return {"url": id, "parse": 0}

    def localProxy(self, params):
        if params.get("kind") == "crypto":
            key, block = bytes(16), bytes(16)
            encrypted = AES.new(key, AES.MODE_ECB).encrypt(block)
            encryptor = Cipher(algorithms.AES(key), modes.ECB()).encryptor()
            assert encrypted == encryptor.update(block) + encryptor.finalize()
            return [200, "application/octet-stream", encrypted, {"X-Fixture": "crypto"}]
        return [200, "application/json", json.dumps({"loop": self._banana_storage.get("fixture", "loop"),
                                                   "proxy": self.getProxyUrl()})]
