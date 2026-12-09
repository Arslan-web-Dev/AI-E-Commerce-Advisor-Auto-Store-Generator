export const APP_IMAGES = {
  hero: {
    src: '/images/hero-business.jpg',
    alt: 'Entrepreneurs reviewing business strategy in a modern workspace',
  },
  dashboardWelcome: {
    src: '/images/dashboard-analytics.jpg',
    alt: 'Business analytics dashboard with charts and performance metrics',
  },
  auth: {
    src: '/images/auth-workspace.jpg',
    alt: 'Modern professional office interior',
  },
  finance: {
    src: '/images/finance-planning.jpg',
    alt: 'Financial planning charts and business reports',
  },
  store: {
    src: '/images/store-ecommerce.jpg',
    alt: 'E-commerce shopping and online retail checkout experience',
  },
  wizard: {
    src: '/images/wizard-planning.jpg',
    alt: 'Business planning documents and market research workspace',
  },
} as const;

export const CATEGORY_IMAGES: Record<string, { src: string; alt: string }> = {
  'Grocery and General Store': {
    src: '/images/category-grocery.jpg',
    alt: 'Fresh grocery products arranged in a modern store',
  },
  'Restaurant and Cafe': {
    src: '/images/category-restaurant.jpg',
    alt: 'Modern restaurant interior with warm ambience',
  },
  'Pharmacy and Medical Store': {
    src: '/images/category-pharmacy.jpg',
    alt: 'Pharmacy shelves with health products',
  },
  'Clothing and Footwear': {
    src: '/images/category-clothing.jpg',
    alt: 'Clothing retail store with apparel displays',
  },
  'Mobile Phones and Accessories': {
    src: '/images/category-electronics.jpg',
    alt: 'Smartphones and mobile accessories on display',
  },
  'Electronics and Appliances': {
    src: 'https://images.unsplash.com/photo-1498049794561-7780e7231661?auto=format&fit=crop&w=1200&q=80',
    alt: 'Consumer electronics and gadgets',
  },
  'Beauty Salon and Cosmetics': {
    src: 'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?auto=format&fit=crop&w=1200&q=80',
    alt: 'Beauty products and cosmetics arrangement',
  },
  'Home Furniture and Decor': {
    src: 'https://images.unsplash.com/photo-1618221195710-dd6b41faaea6?auto=format&fit=crop&w=1200&q=80',
    alt: 'Modern home furniture and decor showroom',
  },
  'Auto Parts and Workshop': {
    src: 'https://images.unsplash.com/photo-1487754180451-c456f719a1fc?auto=format&fit=crop&w=1200&q=80',
    alt: 'Auto workshop tools and vehicle service area',
  },
  'Bakery and Sweets': {
    src: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=1200&q=80',
    alt: 'Fresh bakery items and sweets display',
  },
  'Bookstore and Stationery': {
    src: 'https://images.unsplash.com/photo-1521587760476-6c12a4b040da?auto=format&fit=crop&w=1200&q=80',
    alt: 'Books and stationery in a cozy bookstore',
  },
  'Sports and Fitness Equipment': {
    src: 'https://images.unsplash.com/photo-1534438327276-14e5300c3a48?auto=format&fit=crop&w=1200&q=80',
    alt: 'Fitness gym equipment and training space',
  },
  'Jewellery and Accessories': {
    src: 'https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?auto=format&fit=crop&w=1200&q=80',
    alt: 'Elegant jewellery and accessories',
  },
  'Toys and Kids Products': {
    src: 'https://images.unsplash.com/photo-1515488042361-ee00e0ddd4e4?auto=format&fit=crop&w=1200&q=80',
    alt: 'Colorful toys and kids products',
  },
  'Pet Supplies': {
    src: 'https://images.unsplash.com/photo-1516734212186-a967f81ad0d7?auto=format&fit=crop&w=1200&q=80',
    alt: 'Pet supplies and happy pet care products',
  },
  'Hardware and Construction': {
    src: 'https://images.unsplash.com/photo-1504148455328-c376907d081c?auto=format&fit=crop&w=1200&q=80',
    alt: 'Hardware tools and construction materials',
  },
  'Agriculture and Seeds': {
    src: 'https://images.unsplash.com/photo-1523348837708-15d4a09cfac2?auto=format&fit=crop&w=1200&q=80',
    alt: 'Agricultural plants and seed cultivation',
  },
  'Wholesale and Distribution': {
    src: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=1200&q=80',
    alt: 'Warehouse distribution and wholesale inventory',
  },
};

export function getCategoryImage(category: string) {
  return CATEGORY_IMAGES[category] ?? {
    src: APP_IMAGES.finance.src,
    alt: `${category} business category`,
  };
}
