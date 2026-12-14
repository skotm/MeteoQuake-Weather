// バンドル予算チェック（要件書§7）。
// ホーム初期表示で読み込むJS（indexチャンク）の合計を予算内にする。
// 地図タブ等の遅延チャンクは対象外だが、一覧は表示する。
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const BUDGET_BYTES = 350 * 1024;
const assetsDir = new URL("../dist/assets/", import.meta.url).pathname;

const files = readdirSync(assetsDir)
  .filter((name) => name.endsWith(".js"))
  .map((name) => ({ name, size: statSync(join(assetsDir, name)).size }))
  .sort((a, b) => b.size - a.size);

for (const file of files) {
  console.log(`${(file.size / 1024).toFixed(1).padStart(8)} KB  ${file.name}`);
}

const initial = files.filter((file) => file.name.startsWith("index-"));
const initialBytes = initial.reduce((sum, file) => sum + file.size, 0);
console.log(`initial JS: ${(initialBytes / 1024).toFixed(1)} KB / budget ${(BUDGET_BYTES / 1024).toFixed(0)} KB`);

if (initialBytes > BUDGET_BYTES) {
  console.error("bundle budget exceeded");
  process.exit(1);
}
