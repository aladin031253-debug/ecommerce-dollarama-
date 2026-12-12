/* Static preview data, based on the DOLLARAMA demo catalogue. Prices are in cents. */
window.CATEGORIES = [
  { slug: "electronics", name: "Electronics", emoji: "📱" },
  { slug: "fashion", name: "Fashion", emoji: "👗" },
  { slug: "home-living", name: "Home & Living", emoji: "🛋️" },
  { slug: "beauty", name: "Beauty", emoji: "💄" },
  { slug: "toys-kids", name: "Toys & Kids", emoji: "🧩" },
  { slug: "books-media", name: "Books & Media", emoji: "📚" },
  { slug: "grocery", name: "Grocery", emoji: "🫒" },
  { slug: "outdoors", name: "Outdoors", emoji: "🎒" }
];

window.PRODUCTS = [
  {
    id: 39, name: "TrailForge 40L Hiking Backpack", brand: "TrailForge",
    price: 7999, compareAt: 9999, rating: 4.7, reviews: 7, stock: 48,
    emoji: "🎒", hue: 148, category: "Outdoor Accessories", categorySlug: "outdoors",
    store: "TrailForge Outdoors", storeSlug: "trailforge-outdoors",
    description: "A 40-litre pack with a ventilated back panel, rain cover and enough organisation for a three-day trip."
  },
  {
    id: 1, name: "Nova X5 Pro Smartphone", brand: "Nova",
    price: 42999, compareAt: 52999, rating: 4.6, reviews: 5, stock: 42,
    emoji: "📱", hue: 208, category: "Smartphones", categorySlug: "electronics",
    store: "NovaTech Electronics", storeSlug: "novatech-electronics",
    description: "A 6.7-inch OLED phone with a 50MP triple camera and two-day battery life, without the flagship price tag."
  },
  {
    id: 17, name: "Bouclé Accent Chair", brand: "Hearth & Home",
    price: 24900, compareAt: 31900, rating: 4.6, reviews: 9, stock: 12,
    emoji: "🛋️", hue: 30, category: "Furniture", categorySlug: "home-living",
    store: "Hearth & Home", storeSlug: "hearth-and-home",
    description: "A rounded reading chair upholstered in textured bouclé, with solid oak legs and a seat that holds its shape."
  },
  {
    id: 28, name: "Amber Bloom Eau de Parfum", brand: "Maison Aria",
    price: 5999, compareAt: 7999, rating: 4.6, reviews: 8, stock: 34,
    emoji: "🌸", hue: 326, category: "Fragrances", categorySlug: "beauty",
    store: "GlowLab Beauty", storeSlug: "glowlab-beauty",
    description: "Warm amber and jasmine over a soft vanilla base — generous but never loud, with 8-hour wear."
  },
  {
    id: 46, name: "BuildBlocks Space Station 620pc", brand: "BrickVerse",
    price: 4999, compareAt: 5999, rating: 4.6, reviews: 8, stock: 52,
    emoji: "🚀", hue: 264, category: "Educational Toys", categorySlug: "toys-kids",
    store: "PlayNest Toys", storeSlug: "playnest-toys",
    description: "A 620-piece modular space station with a working airlock and two astronaut figures. Compatible with major brick systems."
  },
  {
    id: 67, name: "The Quiet Atlas (Hardcover)", brand: "Northline Press",
    price: 2499, compareAt: 3299, rating: 4.6, reviews: 5, stock: 64,
    emoji: "📕", hue: 18, category: "Books", categorySlug: "books-media",
    store: "Page & Pen", storeSlug: "page-and-pen",
    description: "A beautifully illustrated collection of quiet places worth travelling for — with maps, essays and nowhere crowded."
  },
  {
    id: 13, name: "Classic Chrono Watch", brand: "Atelier 21",
    price: 12900, compareAt: 16900, rating: 4.4, reviews: 5, stock: 24,
    emoji: "⌚", hue: 40, category: "Watches", categorySlug: "fashion",
    store: "Urban Thread Co.", storeSlug: "urban-thread-co",
    description: "A quietly precise 40mm chronograph with sapphire glass and a quick-release leather strap."
  },
  {
    id: 34, name: "Organic Extra Virgin Olive Oil 1L", brand: "Terra Verde",
    price: 1899, compareAt: 2299, rating: 4.4, reviews: 8, stock: 120,
    emoji: "🫒", hue: 78, category: "Organic Products", categorySlug: "grocery",
    store: "Pantry Prime", storeSlug: "pantry-prime",
    description: "First cold-press organic oil from a single harvest, peppery enough for finishing and sturdy enough for cooking."
  },
  {
    id: 60, name: "4K Dual Dash Cam", brand: "RoadEye",
    price: 11900, compareAt: 14900, rating: 4.4, reviews: 10, stock: 34,
    emoji: "📹", hue: 214, category: "Car Electronics", categorySlug: "electronics",
    store: "AutoEdge Supply", storeSlug: "autoedge-supply",
    description: "Front 4K and rear 1080p recording with night vision, loop recording and a parking-mode sensor."
  },
  {
    id: 3, name: "AeroBook 14 Ultrabook", brand: "Nova",
    price: 89900, compareAt: 104900, rating: 4.3, reviews: 7, stock: 18,
    emoji: "💻", hue: 202, category: "Laptops", categorySlug: "electronics",
    store: "NovaTech Electronics", storeSlug: "novatech-electronics",
    description: "A featherweight 14-inch laptop with an all-day battery, quiet keyboard and a display that punches above its class."
  },
  {
    id: 19, name: "Stoneware Dinner Set (16 pc)", brand: "Terra Table",
    price: 7999, compareAt: 9999, rating: 4.8, reviews: 5, stock: 40,
    emoji: "🍽️", hue: 24, category: "Kitchen Appliances", categorySlug: "home-living",
    store: "Hearth & Home", storeSlug: "hearth-and-home",
    description: "A service for four in reactive-glaze stoneware, dishwasher and microwave safe, with a pleasing hand-thrown feel."
  },
  {
    id: 20, name: "CloudSoft Queen Duvet", brand: "Loom & Lull",
    price: 8999, compareAt: 11999, rating: 4.7, reviews: 6, stock: 72,
    emoji: "🛏️", hue: 216, category: "Bedding", categorySlug: "home-living",
    store: "Hearth & Home", storeSlug: "hearth-and-home",
    description: "A breathable all-season duvet with a cotton sateen shell and baffle-box fill that stays evenly distributed."
  },
  {
    id: 50, name: "Sensory Stacking Rings", brand: "Tiny Minds",
    price: 1699, compareAt: null, rating: 4.7, reviews: 6, stock: 140,
    emoji: "🧩", hue: 330, category: "Baby Toys", categorySlug: "toys-kids",
    store: "PlayNest Toys", storeSlug: "playnest-toys",
    description: "Food-grade silicone rings in graduated sizes, made for teething, stacking and open-ended play."
  },
  {
    id: 80, name: "Wooden Shape Sorter", brand: "Tiny Minds",
    price: 1899, compareAt: 2499, rating: 4.7, reviews: 6, stock: 86,
    emoji: "🧩", hue: 26, category: "Baby Toys", categorySlug: "toys-kids",
    store: "BabyBloom", storeSlug: "babybloom",
    description: "A chunky wooden sorter with smooth, rounded shapes finished in water-based, child-safe paint."
  }
];
