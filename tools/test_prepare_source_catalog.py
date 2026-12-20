import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("catalog", Path(__file__).with_name("prepare_source_catalog.py"))
catalog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(catalog)


class CatalogMergeTest(unittest.TestCase):
    def write(self, directory, name, value):
        path = Path(directory) / name
        path.write_text(json.dumps(value))
        return path

    def test_full_merge_preserves_each_sources_runtime_and_parsers(self):
        with tempfile.TemporaryDirectory() as directory:
            plain = self.write(directory, "plain.json", {"sites": [{"key": "native", "type": 1, "api": "https://native.example/api"}]})
            executable = self.write(directory, "scripts.json", {"origin": "https://scripts.example/config/source.json", "config": {
                "spider": "./runtime.jar;md5;123", "flags": ["vip"], "parses": [{"type": 1, "url": "./parse?url="}],
                "sites": [{"key": "jar", "type": 3, "api": "csp_Original", "ext": {"url": "../rules.json"}},
                          {"key": "python", "type": 3, "api": "./original.py"},
                          {"key": "xml", "type": 0, "api": "./xml"}]}})
            result, skipped = catalog.merge_catalogs([plain, executable], True)
            self.assertEqual(len(result["sites"]), 4)
            self.assertEqual(skipped, [])
            self.assertEqual(result["spider"], "https://scripts.example/config/runtime.jar;md5;123")
            native, jar, python, xml = result["sites"]
            self.assertEqual(native["flags"], [])
            self.assertEqual(native["parses"], [])
            self.assertEqual(native["jar"], "")
            self.assertEqual(jar["ext"]["url"], "https://scripts.example/rules.json")
            self.assertEqual(python["api"], "https://scripts.example/config/original.py")
            self.assertEqual(xml["api"], "https://scripts.example/config/xml")

    def test_duplicates_keep_mirrors_but_distinct_capabilities_are_retained(self):
        with tempfile.TemporaryDirectory() as directory:
            source = {"key": "one", "type": 1, "api": "https://source.example/api", "searchable": 1}
            path = self.write(directory, "sources.json", {"sites": [source,
                dict(source, key="two", name="alias", mirrors=["https://mirror.example/api"]),
                dict(source, key="browse-only", searchable=0)]})
            result, skipped = catalog.merge_catalogs([path], True)
            self.assertEqual(len(result["sites"]), 2)
            self.assertEqual(result["sites"][0]["mirrors"], ["https://mirror.example/api"])
            self.assertEqual(result["sites"][1]["searchable"], 0)
            self.assertEqual([row["key"] for row in skipped], ["two"])

    def test_executables_remain_explicit_opt_in(self):
        with tempfile.TemporaryDirectory() as directory:
            path = self.write(directory, "sources.json", {"sites": [
                {"key": "native", "type": 1, "api": "https://source.example/api"},
                {"key": "python", "type": 3, "api": "https://source.example/source.py"}]})
            result, skipped = catalog.merge_catalogs([path])
            self.assertEqual([site["key"] for site in result["sites"]], ["native"])
            self.assertEqual(len(skipped), 1)

    def test_key_conflict_and_missing_jar_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            conflict = self.write(directory, "conflict.json", {"sites": [
                {"key": "same", "api": "https://one.example/api"},
                {"key": "same", "api": "https://two.example/api"}]})
            with self.assertRaisesRegex(ValueError, "Conflicting"):
                catalog.merge_catalogs([conflict], True)
            missing = self.write(directory, "missing.json", {"sites": [{"key": "java", "type": 3, "api": "csp_Original"}]})
            with self.assertRaisesRegex(ValueError, "no declared archive"):
                catalog.merge_catalogs([missing], True)

    def test_no_default_or_empty_private_catalog(self):
        with self.assertRaisesRegex(ValueError, "public builds contain none"):
            catalog.merge_catalogs([])
        with tempfile.TemporaryDirectory() as directory:
            path = self.write(directory, "empty.json", {"sites": []})
            with self.assertRaises(ValueError):
                catalog.merge_catalogs([path], True)


if __name__ == "__main__":
    unittest.main()
