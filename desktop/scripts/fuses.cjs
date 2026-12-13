'use strict';
// Runs after packaging: flips Electron "fuses" so the shipped binary cannot be repurposed (run as plain Node, attach a debugger via
// command-line flags, or load code from outside the signed app archive).
const path = require('node:path');
exports.default = async function afterPack(ctx) {
  const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');
  const name = ctx.packager.appInfo.productFilename;
  const exe = ctx.electronPlatformName === 'darwin' ? path.join(ctx.appOutDir, `${name}.app`) : ctx.electronPlatformName === 'win32' ? path.join(ctx.appOutDir, `${name}.exe`) : path.join(ctx.appOutDir, ctx.packager.executableName);
  await flipFuses(exe, { version: FuseVersion.V1, resetAdHocDarwinSignature: ctx.electronPlatformName === 'darwin',
    [FuseV1Options.RunAsNode]: false, [FuseV1Options.EnableCookieEncryption]: true, [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false, [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true, [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false });
};
