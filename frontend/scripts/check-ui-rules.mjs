import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const srcRoot = join(import.meta.dirname, "..", "src")

function collectFiles(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      out.push(...collectFiles(full))
    } else if (/\.(ts|tsx|css)$/.test(name)) {
      out.push(full)
    }
  }
  return out
}

const files = collectFiles(srcRoot)
const errors = []
let scrollbarColorCount = 0

for (const file of files) {
  const content = readFileSync(file, "utf8")
  const rel = file.slice(srcRoot.length + 1)

  if (content.includes("::-webkit-scrollbar")) {
    errors.push(`${rel}: 禁止使用 ::-webkit-scrollbar`)
  }
  const colorMatches = content.match(/scrollbar-color\s*:/g)
  if (colorMatches) {
    scrollbarColorCount += colorMatches.length
    if (rel !== "index.css") {
      errors.push(`${rel}: scrollbar-color 只能在 index.css 根元素声明`)
    }
  }
  if (/\bcursor-[a-z-]+|\bcursor\s*:/.test(content)) {
    errors.push(`${rel}: 禁止声明 cursor 样式`)
  }
  if (/\boverflow(?:-[xy])?-(?:auto|scroll)\b/.test(content)) {
    errors.push(`${rel}: 业务及组件代码不直接开启原生滚动条，统一使用 ScrollArea`)
  }
  if (rel === "components/ui/scroll-area.tsx") {
    const trackBlock = content.split("ScrollAreaThumb")[0]
    if (/\bbg-/.test(trackBlock)) {
      errors.push(`${rel}: 滚动条轨道禁止设置背景色`)
    }
  }
}

if (scrollbarColorCount !== 1) {
  errors.push(`index.css: scrollbar-color 应仅在根元素声明一次，当前为 ${scrollbarColorCount} 次`)
}

if (errors.length > 0) {
  console.error("前端规范检查未通过：\n" + errors.map((e) => `  - ${e}`).join("\n"))
  process.exit(1)
}

console.log(`前端规范检查通过（扫描 ${files.length} 个文件）`)
