import { NextResponse, type NextRequest } from 'next/server';
import { evaluateCorsOrigin } from '@/lib/security/cors';

export async function proxy(request: NextRequest) {
  const forwardedProto = request.headers.get('x-forwarded-proto');
  if (process.env.NODE_ENV === 'production' && forwardedProto === 'http') {
    const secureUrl = request.nextUrl.clone();
    secureUrl.protocol = 'https:';
    return NextResponse.redirect(secureUrl, 308);
  }

  const origin = request.headers.get('origin');
  const isApi = request.nextUrl.pathname.startsWith('/api/');

  if (!isApi) {
    return NextResponse.next();
  }

  const cors = await evaluateCorsOrigin(origin);

  if (request.method === 'OPTIONS') {
    if (cors.hasOrigin && !cors.allowed) {
      return NextResponse.json(
        { error: 'Origin not allowed' },
        { status: 403, headers: cors.headers },
      );
    }
    return new NextResponse(null, { status: 204, headers: cors.headers });
  }

  const res = NextResponse.next();
  for (const [k, v] of Object.entries(cors.headers)) {
    res.headers.set(k, v);
  }
  return res;
}

export const config = {
  matcher: ['/api/:path*'],
};
