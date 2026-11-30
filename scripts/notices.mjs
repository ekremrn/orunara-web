import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
const notices = [await readFile("public/NOTICE.txt", "utf8")];
for (const [dir, entry] of Object.entries(lock.packages)) {
  if (!dir || entry.dev) continue;
  const files = await readdir(dir).catch(() => []);
  for (const name of files
    .sort()
    .filter((name) =>
      /^(license|licence|notice|copying)(\..*)?$/i.test(name),
    )) {
    const file = path.join(dir, name);
    notices.push(
      dir.slice("node_modules/".length) +
        " " +
        entry.version +
        " — " +
        name +
        "\n" +
        (await readFile(file, "utf8")),
    );
  }
}
await writeFile(path.join(process.env.WEB_DIST || "dist", "THIRD-PARTY-LICENSES.txt"), notices.join("\n\n"));
