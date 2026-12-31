// Keeps mirror URLs out of pnpm-lock.yaml. pnpm rebuilds each URL from the configured
// registry and still verifies the download against the recorded integrity hash.
module.exports = {
  hooks: {
    afterAllResolved(lockfile) {
      for (const pkg of Object.values(lockfile.packages ?? {})) {
        if (pkg.resolution?.integrity) delete pkg.resolution.tarball
      }
      return lockfile
    },
  },
}
