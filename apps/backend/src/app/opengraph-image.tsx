import { ImageResponse } from 'next/og';

export const runtime = 'edge';
export const alt = 'FeasibilityAdvisor — Business feasibility and e-commerce planning for Pakistan';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '84px', color: '#f4f7ff', background: 'linear-gradient(135deg, #0b1326 0%, #172b3b 100%)', fontFamily: 'Arial' }}>
        <div style={{ color: '#4edea3', fontSize: 25, fontWeight: 700, letterSpacing: 5 }}>BUSINESS INTELLIGENCE FOR PAKISTAN</div>
        <div style={{ marginTop: 38, fontSize: 76, fontWeight: 800, letterSpacing: -3 }}>FeasibilityAdvisor</div>
        <div style={{ marginTop: 24, color: '#c2cde2', fontSize: 32 }}>Evaluate ideas. Understand markets.</div>
        <div style={{ marginTop: 10, color: '#c2cde2', fontSize: 32 }}>Plan your next business with confidence.</div>
        <div style={{ marginTop: 54, width: 330, height: 7, borderRadius: 8, background: 'linear-gradient(90deg, #4edea3, #4cd7f6)' }} />
      </div>
    ),
    { ...size },
  );
}
