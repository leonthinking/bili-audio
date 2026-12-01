import type { NextConfig } from 'next';

const config: NextConfig = {
  agentRules: false,
  serverExternalPackages: ['ffmpeg-static'],
  outputFileTracingIncludes: { '/api/export': ['./node_modules/ffmpeg-static/ffmpeg'] },
  poweredByHeader: false,
};
export default config;
