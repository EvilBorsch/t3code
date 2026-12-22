// oxlint-disable effecttsgo/node-builtin-import -- Runs in both pre-Effect boot/publish scripts and Node extraction.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

const TAR_BLOCK_SIZE = 512;

export interface TarFileEntry {
  readonly path: string;
  readonly contents: Uint8Array;
  readonly mode?: number;
}

function normalizeArchivePath(rawPath: string): string {
  const normalized = rawPath.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (normalized.length === 0 || normalized.endsWith("/")) {
    throw new Error(`Invalid tar entry path: "${rawPath}"`);
  }
  const parts = normalized.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    throw new Error(`Unsafe tar entry path: "${rawPath}"`);
  }
  return normalized;
}

function writeOctal(buffer: Buffer, offset: number, length: number, value: number): void {
  const octal = value.toString(8).padStart(length - 1, "0");
  buffer.write(octal.slice(-(length - 1)), offset, length - 1, "ascii");
  buffer[offset + length - 1] = 0;
}

function buildHeaderBlock(input: {
  readonly name: string;
  readonly prefix: string;
  readonly size: number;
  readonly mode: number;
  readonly typeFlag: string;
}): Buffer {
  const header = Buffer.alloc(TAR_BLOCK_SIZE, 0);
  header.write(input.name, 0, Math.min(100, Buffer.byteLength(input.name)), "utf8");
  writeOctal(header, 100, 8, input.mode);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, input.size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header.write(input.typeFlag, 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  if (input.prefix.length > 0) {
    header.write(input.prefix, 345, Math.min(155, Buffer.byteLength(input.prefix)), "utf8");
  }
  let checksum = 0;
  for (let index = 0; index < TAR_BLOCK_SIZE; index += 1) {
    checksum += header[index] ?? 0;
  }
  const checksumText = checksum.toString(8).padStart(6, "0");
  header.write(checksumText, 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function encodePaxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  let totalLength = Buffer.byteLength(body, "utf8") + 1;
  while (true) {
    const candidate = `${totalLength}${body}`;
    const candidateBytes = Buffer.byteLength(candidate, "utf8");
    if (candidateBytes === totalLength) {
      return Buffer.from(candidate, "utf8");
    }
    totalLength = candidateBytes;
  }
}

function splitUstarPath(
  archivePath: string,
): { readonly name: string; readonly prefix: string } | null {
  if (Buffer.byteLength(archivePath, "utf8") <= 100) {
    return { name: archivePath, prefix: "" };
  }
  const slashIndex = archivePath.lastIndexOf("/");
  if (slashIndex <= 0) return null;
  const prefix = archivePath.slice(0, slashIndex);
  const name = archivePath.slice(slashIndex + 1);
  if (Buffer.byteLength(name, "utf8") <= 100 && Buffer.byteLength(prefix, "utf8") <= 155) {
    return { name, prefix };
  }
  return null;
}

function padToTarBlock(data: Uint8Array): Buffer {
  const remainder = data.byteLength % TAR_BLOCK_SIZE;
  if (remainder === 0) return Buffer.from(data);
  return Buffer.concat([data, Buffer.alloc(TAR_BLOCK_SIZE - remainder, 0)]);
}

/** Пакует список файлов в детерминированный ustar/PAX `.tar.gz` без внешних утилит. */
export function createTarGzBuffer(entries: ReadonlyArray<TarFileEntry>): Buffer {
  const chunks: Buffer[] = [];
  const sorted = [...entries].sort((left, right) => left.path.localeCompare(right.path));
  for (const entry of sorted) {
    const archivePath = normalizeArchivePath(entry.path);
    const mode = entry.mode ?? 0o644;
    const split = splitUstarPath(archivePath);
    if (split !== null) {
      chunks.push(
        buildHeaderBlock({
          name: split.name,
          prefix: split.prefix,
          size: entry.contents.byteLength,
          mode,
          typeFlag: "0",
        }),
      );
    } else {
      const paxData = encodePaxRecord("path", archivePath);
      chunks.push(
        buildHeaderBlock({
          name: "PaxHeaders.0/entry",
          prefix: "",
          size: paxData.byteLength,
          mode: 0o644,
          typeFlag: "x",
        }),
      );
      chunks.push(padToTarBlock(paxData));
      const fallbackName = archivePath.slice(-100);
      chunks.push(
        buildHeaderBlock({
          name: fallbackName,
          prefix: "",
          size: entry.contents.byteLength,
          mode,
          typeFlag: "0",
        }),
      );
    }
    if (entry.contents.byteLength > 0) {
      chunks.push(padToTarBlock(entry.contents));
    }
  }
  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));
  return NodeZlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

function readNullTerminated(buffer: Buffer, start: number, length: number): string {
  const slice = buffer.subarray(start, start + length);
  const zero = slice.indexOf(0);
  return (zero === -1 ? slice : slice.subarray(0, zero)).toString("utf8");
}

function parseOctal(buffer: Buffer, start: number, length: number): number {
  const raw = readNullTerminated(buffer, start, length).trim();
  if (raw.length === 0) return 0;
  const parsed = Number.parseInt(raw, 8);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid tar octal field: "${raw}"`);
  }
  return parsed;
}

function parsePaxPath(data: Buffer): string | undefined {
  let offset = 0;
  while (offset < data.byteLength) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(data.subarray(offset, space).toString("ascii"), 10);
    if (!Number.isFinite(length) || length <= 0 || offset + length > data.byteLength) break;
    const record = data.subarray(space + 1, offset + length - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (eq > 0 && record.slice(0, eq) === "path") {
      return record.slice(eq + 1);
    }
    offset += length;
  }
  return undefined;
}

function isZeroBlock(buffer: Buffer, offset: number): boolean {
  for (let index = 0; index < TAR_BLOCK_SIZE; index += 1) {
    if (buffer[offset + index] !== 0) return false;
  }
  return true;
}

/** Распаковывает `.tar.gz` в `destinationDir`, принимая только обычные файлы и каталоги без path traversal. */
export function extractTarGzBuffer(archiveBuffer: Uint8Array, destinationDir: string): number {
  const tar = NodeZlib.gunzipSync(archiveBuffer);
  const resolvedRoot = NodePath.resolve(destinationDir);
  NodeFS.mkdirSync(resolvedRoot, { recursive: true });

  let offset = 0;
  let extractedFiles = 0;
  let nextPaxPath: string | undefined;

  while (offset + TAR_BLOCK_SIZE <= tar.byteLength) {
    if (isZeroBlock(tar, offset)) {
      offset += TAR_BLOCK_SIZE;
      continue;
    }
    const header = tar.subarray(offset, offset + TAR_BLOCK_SIZE);
    const name = readNullTerminated(header, 0, 100);
    const prefix = readNullTerminated(header, 345, 155);
    const size = parseOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] ?? 0);
    offset += TAR_BLOCK_SIZE;

    const paddedSize = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    if (offset + size > tar.byteLength) {
      throw new Error("Truncated tar archive.");
    }
    const data = tar.subarray(offset, offset + size);
    offset += paddedSize;

    if (typeFlag === "x") {
      nextPaxPath = parsePaxPath(data);
      continue;
    }
    if (typeFlag === "g") {
      continue;
    }

    const rawPath = nextPaxPath ?? (prefix.length > 0 ? `${prefix}/${name}` : name);
    nextPaxPath = undefined;

    if (typeFlag === "5") {
      const dirPath = rawPath.replace(/\/+$/, "");
      if (dirPath.length > 0) {
        const safeDir = normalizeArchivePath(dirPath);
        const targetDir = NodePath.resolve(resolvedRoot, safeDir);
        if (targetDir !== resolvedRoot && !targetDir.startsWith(`${resolvedRoot}${NodePath.sep}`)) {
          throw new Error(`Tar directory escapes destination: "${rawPath}"`);
        }
        NodeFS.mkdirSync(targetDir, { recursive: true });
      }
      continue;
    }
    if (typeFlag !== "0" && typeFlag !== "\0") {
      throw new Error(`Unsupported tar entry type "${typeFlag}" for "${rawPath}"`);
    }

    const safePath = normalizeArchivePath(rawPath);
    const targetPath = NodePath.resolve(resolvedRoot, safePath);
    if (!targetPath.startsWith(`${resolvedRoot}${NodePath.sep}`)) {
      throw new Error(`Tar file escapes destination: "${rawPath}"`);
    }
    NodeFS.mkdirSync(NodePath.dirname(targetPath), { recursive: true });
    NodeFS.writeFileSync(targetPath, data);
    extractedFiles += 1;
  }

  return extractedFiles;
}
