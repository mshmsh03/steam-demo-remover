'use strict';

// Package billing types that cost nothing: NoCost and FreeOnDemand.
const FREE_BILLING_TYPES = new Set([0, 12]);

// Steam's ELicenseFlags.Expired. Steam answers InvalidParam (8) when asked to remove such a license.
const EXPIRED = 8;

const typeOf = (app) => (typeof app?.type === 'string' ? app.type.toLowerCase() : '');
const isDemo = (app) => typeOf(app) === 'demo';
const isAddon = (app) => typeOf(app) === 'dlc';

// A name that says demo or trial version.
// "Demo" as a word of its own: "Ghostrunner Demo", "El Culto(Demo)" and "【DEMOver.】", not "Demon Core"
// or "Demolition". "Trial" only next to a word that says it is a cut-down version: "Free Trial",
// "Taster Trial", "Trial Version", "Trial Edition". On its own it is too often the game's real title
// ("Hunter's Trial", "Trial of the Towers"). 体験版 is Japanese for trial version.
const START = '(?<![\\p{L}\\p{N}])';
const END = '(?![\\p{L}\\p{N}])';
const SAYS_DEMO = new RegExp(
  `${START}(?:demo|demover|(?:free|taster)\\s+trial)${END}|${START}trial\\s+(?:version|edition)|体験版`,
  'iu',
);
const isGameNamedDemo = (app) => typeOf(app) === 'game' && SAYS_DEMO.test(app.name || '');

/**
 * Decide which demos are safe to remove from the account.
 *
 * Removing works per app, and takes the license that grants the app with it. So a demo is
 * picked only when every license of yours that grants it is a free package holding nothing
 * but demos: that way a removal can never take a game, DLC or tool along. A demo whose license
 * Steam has marked expired is left out too, because Steam refuses to remove those.
 *
 * Some demos were published as games, so Steam does not call them demos. Those are listed
 * apart, in `named`, for the caller to offer: a game whose name says demo or trial version, where
 * every license of yours that grants it is a free package holding that one game and nothing else.
 *
 * Some demos come in a free package together with their add-ons (DLC). Those are listed apart
 * too, in `withAddons`, each with the names of the add-ons a removal takes along: every license
 * of yours that grants the demo is a free package, not expired, holding only demos and add-ons.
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
  const isFree = (packageId) => !!packages[packageId] && FREE_BILLING_TYPES.has(Number(packages[packageId].billingtype));
  const removablePackage = new Map();
  const grantedBy = new Map();
  for (const packageId of packageIds) {
    const appIds = packages[packageId]?.appids ?? [];
    removablePackage.set(packageId, isFree(packageId) && appIds.length > 0 && appIds.every((id) => isDemo(apps[id])));
    for (const appId of appIds) {
      if (!grantedBy.has(appId)) grantedBy.set(appId, []);
      grantedBy.get(appId).push(packageId);
    }
  }
  const holdsOnly = (packageId, appId) => packages[packageId].appids.length === 1 && Number(packages[packageId].appids[0]) === appId;
  const holdsDemosAndAddons = (packageId) => isFree(packageId) && !expiredPackage.has(packageId)
    && packages[packageId].appids.every((id) => isDemo(apps[id]) || isAddon(apps[id]));
  const addonNames = (packageIds) => [...new Set(packageIds.flatMap((id) => packages[id].appids))]
    .filter((id) => isAddon(apps[id]))
    .map((id) => apps[id].name || `App ${id}`);

  const targets = [];
  const named = [];
  const withAddons = [];
  const bundled = [];
  const expired = [];
  let notDemo = 0;
  let unknown = 0;
  for (const appId of [...grantedBy.keys()].sort((a, b) => a - b)) {
    const app = apps[appId];
    if (!app?.type) { unknown++; continue; }
    const name = app.name || `App ${appId}`;
    const grantingPackages = grantedBy.get(appId);
    if (!isDemo(app)) {
      const alone = grantingPackages.every((id) => isFree(id) && holdsOnly(id, appId) && !expiredPackage.has(id));
      if (isGameNamedDemo(app) && alone) named.push({ appid: appId, name, packages: grantingPackages });
      else notDemo++;
    } else if (!grantingPackages.every((id) => removablePackage.get(id))) {
      if (grantingPackages.every(holdsDemosAndAddons)) {
        withAddons.push({ appid: appId, name, packages: grantingPackages, addons: addonNames(grantingPackages) });
      } else {
        bundled.push({ appid: appId, name });
      }
    } else if (grantingPackages.some((id) => expiredPackage.has(id))) {
      expired.push({ appid: appId, name });
    } else {
      targets.push({ appid: appId, name, packages: grantingPackages });
    }
  }

  return {
    targets,
    named,
    withAddons,
    kept: { notDemo, unknown, bundled, expired, borrowedLicenses: licenses.length - own.length },
    ownLicenses: own.length,
  };
}

module.exports = { pickDemos };
