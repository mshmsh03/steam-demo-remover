'use strict';

// Package billing types that cost nothing: NoCost and FreeOnDemand.
const FREE_BILLING_TYPES = new Set([0, 12]);

// Steam's ELicenseFlags.Expired. Steam answers InvalidParam (8) when asked to remove such a license.
const EXPIRED = 8;

const isDemo = (app) => typeof app?.type === 'string' && app.type.toLowerCase() === 'demo';

/**
 * Decide which demos are safe to remove from the account.
 *
 * Removing works per app, and takes the license that grants the app with it. So a demo is
 * picked only when every license of yours that grants it is a free package holding nothing
 * but demos: that way a removal can never take a game, DLC or tool along. A demo whose license
 * Steam has marked expired is left out too, because Steam refuses to remove those.
 *
 * @param {object} input
 * @param {number} input.ownAccountId - the signed-in account's id
 * @param {{package_id: number, owner_id: number, flags?: number}[]} input.licenses - the account's license list
 * @param {Object<string, {billingtype: number, appids: number[]}|null>} input.packages
 * @param {Object<string, {type?: string, name?: string}>} input.apps
 */
function pickDemos({ ownAccountId, licenses, packages, apps }) {
  // Family-shared licenses carry the lender's id; they are not ours to remove.
  const own = licenses.filter((l) => Number(l.owner_id) === Number(ownAccountId));
  const packageIds = [...new Set(own.map((l) => Number(l.package_id)))].sort((a, b) => a - b);

  const expiredPackage = new Set(own.filter((l) => Number(l.flags) & EXPIRED).map((l) => Number(l.package_id)));
  const removablePackage = new Map();
  const grantedBy = new Map();
  for (const packageId of packageIds) {
    const info = packages[packageId];
    const appIds = info?.appids ?? [];
    removablePackage.set(
      packageId,
      !!info && FREE_BILLING_TYPES.has(Number(info.billingtype)) && appIds.length > 0 && appIds.every((id) => isDemo(apps[id])),
    );
    for (const appId of appIds) {
      if (!grantedBy.has(appId)) grantedBy.set(appId, []);
      grantedBy.get(appId).push(packageId);
    }
  }

  const targets = [];
  const bundled = [];
  const expired = [];
  let notDemo = 0;
  let unknown = 0;
  for (const appId of [...grantedBy.keys()].sort((a, b) => a - b)) {
    const app = apps[appId];
    if (!app?.type) { unknown++; continue; }
    if (!isDemo(app)) { notDemo++; continue; }
    const name = app.name || `App ${appId}`;
    const grantingPackages = grantedBy.get(appId);
    if (!grantingPackages.every((id) => removablePackage.get(id))) {
      bundled.push({ appid: appId, name });
    } else if (grantingPackages.some((id) => expiredPackage.has(id))) {
      expired.push({ appid: appId, name });
    } else {
      targets.push({ appid: appId, name, packages: grantingPackages });
    }
  }

  return {
    targets,
    kept: { notDemo, unknown, bundled, expired, borrowedLicenses: licenses.length - own.length },
    ownLicenses: own.length,
  };
}

module.exports = { pickDemos };
