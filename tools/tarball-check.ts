export type TarballCheck = Readonly<{
  hasReadme: boolean;
  hasLicense: boolean;
  hasTestArtifacts: boolean;
  /** Test-only helpers from src/testkit; the package build excludes that directory. */
  hasTestkit: boolean;
}>;

export function inspectTarballListing(listing: string): TarballCheck {
  const files = listing.trim().split(/\r?\n/).map((file) => file.replaceAll("\\", "/")).filter(Boolean);
  const hasReadme = files.some((file) => /package\/README\.md$/i.test(file));
  const hasLicense = files.some((file) => /package\/LICENSE$/i.test(file));
  const hasTestArtifacts = files.some((file) => /\.test\.(d\.ts|js|js\.map|ts|tsx)$/.test(file));
  const hasTestkit = files.some((file) => /(^|\/)testkit\//.test(file));
  return { hasReadme, hasLicense, hasTestArtifacts, hasTestkit };
}
