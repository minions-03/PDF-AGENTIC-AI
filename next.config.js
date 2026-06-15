/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // We can configure webpack to ignore some node modules on the client if necessary, 
  // but since we only import pdf-parse on the server side, it is not required.
};

export default nextConfig;
