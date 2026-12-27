/**
 * The package registries a project gets when it allows installs (A4b.3, DESIGN § One agent runtime, tier 2): the
 * default allow list, and nothing else. Each entry is the host a package manager really downloads from, measured or
 * documented, not a whole CDN: a registry's tarball host is listed, a shared bucket (storage.googleapis.com) is not.
 * A project that needs more adds hosts to its own list; a block on any of these still wins.
 */
export interface RegistryGroup {
  readonly manager: string;
  readonly hosts: readonly string[];
}

export const PACKAGE_REGISTRIES: readonly RegistryGroup[] = [
  { manager: 'npm', hosts: ['registry.npmjs.org', 'registry.yarnpkg.com'] },
  { manager: 'pip', hosts: ['pypi.org', 'files.pythonhosted.org'] },
  { manager: 'cargo', hosts: ['crates.io', 'index.crates.io', 'static.crates.io'] },
  { manager: 'go', hosts: ['proxy.golang.org', 'sum.golang.org'] },
  {
    manager: 'apt',
    hosts: ['deb.debian.org', 'security.debian.org', 'archive.ubuntu.com', 'security.ubuntu.com'],
  },
  { manager: 'apk', hosts: ['dl-cdn.alpinelinux.org'] },
  { manager: 'maven', hosts: ['repo.maven.apache.org', 'repo1.maven.org'] },
  { manager: 'gem', hosts: ['rubygems.org', 'index.rubygems.org'] },
  { manager: 'nuget', hosts: ['api.nuget.org'] },
  { manager: 'playwright', hosts: ['cdn.playwright.dev', 'playwright.download.prss.microsoft.com'] },
];

/** Every registry host, as allow-list patterns. */
export const REGISTRY_HOSTS: readonly string[] = PACKAGE_REGISTRIES.flatMap((group) => group.hosts);
