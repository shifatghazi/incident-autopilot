import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Benchmark and incident JSON files are read from ./data at build time.
  outputFileTracingIncludes: { '/**': ['./data/**/*.json'] },
  turbopack: { root: path.join(here, '../..') },
};

export default nextConfig;
