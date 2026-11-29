import { sign } from "@electron/osx-sign";

// Без сертификата бандл остаётся со стоковой linker-подписью Electron, и TCC снова и снова
// спрашивает доступ к папкам. Ad-hoc подпись всего бандла это чинит; самоподписанный
// сертификат в T3CODE_DESKTOP_LOCAL_SIGN_IDENTITY сохраняет разрешения между пересборками
// и даёт Squirrel.Mac ставить обновления форка: он сверяет их подпись с установленной сборкой.
export default async function signMacosLocal(context: {
  readonly electronPlatformName: string;
  readonly appOutDir: string;
  readonly packager: { readonly appInfo: { readonly productFilename: string } };
}): Promise<void> {
  if (context.electronPlatformName !== "darwin") {
    return;
  }
  await sign({
    app: `${context.appOutDir}/${context.packager.appInfo.productFilename}.app`,
    identity: process.env.T3CODE_DESKTOP_LOCAL_SIGN_IDENTITY ?? "-",
    identityValidation: false,
    // Без Developer ID сборка ведёт себя как неподписанная: hardened runtime не нужен,
    // а сервер штампов Apple для такой подписи бесполезен и лишь добавляет сетевой сбой.
    optionsForFile: () => ({ hardenedRuntime: false, timestamp: "none" }),
    batchCodesignCalls: true,
  });
}
