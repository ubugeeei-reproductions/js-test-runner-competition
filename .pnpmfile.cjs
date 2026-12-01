// Keep Vite+ on its bundled Vitest/provider pair while standalone Vitest is updated.
// A root optional peer would otherwise make Vite+ load the standalone 5.1.2 provider.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === "vite-plus" && pkg.version === "1.1.0") {
        delete pkg.peerDependencies["@vitest/browser-playwright"];
        delete pkg.peerDependenciesMeta["@vitest/browser-playwright"];
        pkg.dependencies["@vitest/browser-playwright"] = "5.0.3";
      }
      if (pkg.name === "@vitest/browser-playwright" && pkg.version === "5.0.3") {
        delete pkg.peerDependencies.vitest;
        pkg.dependencies.vitest = "5.0.3";
      }
      if (pkg.name === "vitest" && pkg.version === "5.0.3") {
        delete pkg.peerDependencies["@vitest/browser-playwright"];
        delete pkg.peerDependenciesMeta["@vitest/browser-playwright"];
      }
      return pkg;
    },
  },
};
