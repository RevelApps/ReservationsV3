"""The api and worker images contain every runtime dependency (block B03 regression).

npm nests a package under a workspace (apps/api/node_modules/...) when the
root already holds another version of it. In B03 kysely was nested that way
and the Dockerfile copied only the root node_modules, so the api image could
not start ("Cannot find module 'kysely'"). The CI image smoke test caught it;
this check catches it without Docker.

Run: python3 -m unittest discover -s scripts/tests -v
"""
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
IMAGE_APPS = ("api", "worker")


def load(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as handle:
        return handle.read()


def copied_paths(dockerfile, app):
    """Destination paths the <app> stage copies from its <app>-deps stage."""
    pattern = re.compile(rf"^COPY --from={app}-deps /repo/(\S+) (\S+)$", re.M)
    return {source for source, _ in pattern.findall(dockerfile)}


def nested_runtime_packages(lock):
    """Workspace-nested lockfile entries that a production install keeps."""
    nested = {}
    for key, meta in lock["packages"].items():
        match = re.match(r"^((?:apps|packages)/[^/]+/node_modules)/", key)
        if match and not meta.get("dev") and not meta.get("devOptional") and not meta.get("optional"):
            nested.setdefault(match.group(1), []).append(key)
    return nested


class ImageDependencies(unittest.TestCase):
    def setUp(self):
        self.dockerfile = load("Dockerfile")
        self.lock = json.loads(load("package-lock.json"))

    def test_every_nested_runtime_package_reaches_the_images(self):
        nested = nested_runtime_packages(self.lock)
        for app in IMAGE_APPS:
            copied = copied_paths(self.dockerfile, app)
            self.assertIn("node_modules", copied, app)
            for folder in (f"apps/{app}/node_modules", "packages/contracts/node_modules",
                           "packages/observability/node_modules", "packages/backend/node_modules"):
                self.assertIn(folder, copied, f"{app} image misses {folder}")
            # The shared backend package itself (block B07), built in the build stage.
            self.assertEqual(self.dockerfile.count("COPY --from=build /repo/packages/backend/dist packages/backend/dist"),
                             len(IMAGE_APPS))
            for folder, packages in nested.items():
                if folder.startswith("apps/") and not folder.startswith(f"apps/{app}/"):
                    continue
                self.assertIn(folder, copied, f"{app} image misses {packages}")

    def test_the_images_keep_the_native_argon2_binary(self):
        # Both images load @guestit/backend, which loads @node-rs/argon2 at start; its native binary
        # is an optional package per platform. --omit=optional dropped it from the worker image, which
        # then crashed on start ("Cannot find native binding"), found on the first server deploy.
        self.assertIn("@node-rs/argon2", json.loads(load("packages/backend/package.json"))["dependencies"])
        for app in IMAGE_APPS:
            match = re.search(rf"^FROM manifests AS {app}-deps\nRUN (.+?)(?=\n\n|\nFROM )", self.dockerfile, re.M | re.S)
            self.assertIsNotNone(match, f"{app}-deps stage")
            stage = match.group(1)
            self.assertNotIn("--omit=optional", stage, app)
            self.assertIn("node -e \"require('@node-rs/argon2')\"", stage, app)

    def test_the_database_layer_has_a_single_kysely(self):
        versions = {k: v["version"] for k, v in self.lock["packages"].items() if k.endswith("node_modules/kysely")}
        self.assertEqual(list(versions), ["node_modules/kysely"], versions)
        # api, worker and @guestit/backend (block B07) share one Kysely, one pg and one pg-boss.
        for manifest in ("apps/api/package.json", "apps/worker/package.json", "packages/backend/package.json"):
            declared = json.loads(load(manifest))["dependencies"]
            self.assertEqual(versions["node_modules/kysely"], declared["kysely"], manifest)
        for name in ("pg", "pg-boss"):
            copies = [k for k in self.lock["packages"] if k.endswith(f"node_modules/{name}")]
            self.assertEqual(copies, [f"node_modules/{name}"], name)


if __name__ == "__main__":
    unittest.main()
