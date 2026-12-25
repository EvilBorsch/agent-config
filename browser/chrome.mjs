// Обычный Chrome: где он установлен и открыт ли сейчас. Управляет им расширение browse.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const BROWSE_EXTENSION = "mfnicocicmmlkpjnaffgihfjhdgjkdjg";

const HOME = os.homedir();
const IS_WIN = process.platform === "win32";
const IS_MAC = process.platform === "darwin";

/** Установленный Chrome и папка его профилей; CHROME_EXE выбирает другой Chrome. */
export function findChrome() {
  const candidates = IS_WIN
    ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
        .filter(Boolean)
        .map((dir) => path.join(dir, "Google", "Chrome", "Application", "chrome.exe"))
    : IS_MAC
      ? ["/Applications", path.join(HOME, "Applications")].map((dir) => path.join(dir, "Google Chrome.app", "Contents", "MacOS", "Google Chrome"))
      : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"];
  const exe = [process.env.CHROME_EXE, ...candidates].find((file) => file && fs.existsSync(file));
  if (!exe) return null;

  const data = IS_WIN
    ? path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "User Data")
    : IS_MAC
      ? path.join(HOME, "Library", "Application Support", "Google", "Chrome")
      : path.join(HOME, ".config", "google-chrome");
  return { exe, data };
}

export function isChromeRunning({ data }) {
  if (IS_WIN) return fs.existsSync(path.join(data, "lockfile"));
  try {
    // Ссылка вида `<компьютер>-<pid>`; после аварийного завершения она остаётся.
    process.kill(Number(fs.readlinkSync(path.join(data, "SingletonLock")).split("-").at(-1)), 0);
    return true;
  } catch {
    return false;
  }
}

/** Папка профиля, в котором установлено расширение. */
export function findProfileWith({ data }, extension) {
  try {
    return fs.readdirSync(data).find((profile) => fs.existsSync(path.join(data, profile, "Extensions", extension)));
  } catch {
    return undefined; // Chrome ещё не открывали или macOS не пускает в его профиль; тогда расширение найдёт сам browse.
  }
}
