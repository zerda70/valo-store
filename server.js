const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const CLIENT_PLATFORM =
  'ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9';
const VP_CURRENCY_ID = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741';
const SKIN_LEVEL_ITEM_TYPE_ID = 'e7c63390-eda7-46e0-bb7a-a6abdacd2433';

// Cache data versi client, skin, tier, bundle, dan item kosmetik selama 1 jam
let cache = {
  version: null,
  levelToSkinMap: null,
  bundlesMap: null,
  extraItemsMap: null,
  lastUpdated: 0,
};

async function getValorantMeta() {
  const ONE_HOUR = 3600 * 1000;
  if (
    cache.version &&
    cache.levelToSkinMap &&
    cache.bundlesMap &&
    cache.extraItemsMap &&
    Date.now() - cache.lastUpdated < ONE_HOUR
  ) {
    return cache;
  }

  const [verRes, weaponsRes, tiersRes, bundlesRes, buddiesRes, cardsRes, spraysRes, titlesRes] =
    await Promise.all([
      fetch('https://valorant-api.com/v1/version'),
      fetch('https://valorant-api.com/v1/weapons'),
      fetch('https://valorant-api.com/v1/contenttiers'),
      fetch('https://valorant-api.com/v1/bundles'),
      fetch('https://valorant-api.com/v1/buddies'),
      fetch('https://valorant-api.com/v1/playercards'),
      fetch('https://valorant-api.com/v1/sprays'),
      fetch('https://valorant-api.com/v1/playertitles'),
    ]);

  const [verData, weaponsData, tiersData, bundlesData, buddiesData, cardsData, spraysData, titlesData] =
    await Promise.all([
      verRes.json(),
      weaponsRes.json(),
      tiersRes.json(),
      bundlesRes.json(),
      buddiesRes.json(),
      cardsRes.json(),
      spraysRes.json(),
      titlesRes.json(),
    ]);

  // 1. Mapping Grade / Tier (Select, Deluxe, Premium, Exclusive, Ultra)
  const tiersMap = {};
  for (const tier of tiersData.data || []) {
    tiersMap[tier.uuid.toLowerCase()] = {
      name: tier.devName,
      displayName: tier.displayName,
      rank: tier.rank, // 0=Select, 1=Deluxe, 2=Premium, 3=Exclusive, 4=Ultra
      color: tier.highlightColor ? `#${tier.highlightColor.slice(0, 6)}` : '#64748b',
      icon: tier.displayIcon || '',
    };
  }

  const defaultTier = {
    name: 'Other',
    displayName: 'Standard / Lainnya',
    rank: -1,
    color: '#64748b',
    icon: '',
  };

  // 2. Mapping setiap skin level UUID ke data skin induknya (termasuk video preview level tertinggi / chroma)
  const levelToSkinMap = {};
  for (const weapon of weaponsData.data || []) {
    for (const skin of weapon.skins || []) {
      const baseLevel = skin.levels && skin.levels[0];
      if (!baseLevel) continue;

      const tier = skin.contentTierUuid
        ? tiersMap[skin.contentTierUuid.toLowerCase()] || defaultTier
        : defaultTier;

      const videoLevel = [...skin.levels].reverse().find((lvl) => lvl.streamedVideo);
      const videoChroma = (skin.chromas || []).find((c) => c.streamedVideo);
      const previewVideo =
        (videoLevel && videoLevel.streamedVideo) ||
        (videoChroma && videoChroma.streamedVideo) ||
        null;

      const skinInfo = {
        skinUuid: skin.uuid.toLowerCase(),
        baseLevelUuid: baseLevel.uuid.toLowerCase(),
        name: skin.displayName,
        weaponName: weapon.displayName,
        icon:
          skin.displayIcon ||
          baseLevel.displayIcon ||
          (skin.chromas && skin.chromas[0] && (skin.chromas[0].fullRender || skin.chromas[0].displayIcon)) ||
          '',
        video: previewVideo,
        tier,
      };

      for (const level of skin.levels) {
        levelToSkinMap[level.uuid.toLowerCase()] = skinInfo;
      }
    }
  }

  // 3. Mapping Bundles
  const bundlesMap = {};
  for (const b of bundlesData.data || []) {
    bundlesMap[b.uuid.toLowerCase()] = {
      name: b.displayName,
      subText: b.displayNameSubText || '',
      description: b.description || '',
      displayIcon: b.displayIcon || b.displayIcon2 || '',
      verticalPromoImage: b.verticalPromoImage || '',
    };
  }

  // 4. Mapping Item Kosmetik Tambahan dalam Bundle (Buddy, Card, Spray, Title)
  const extraItemsMap = {};

  for (const buddy of buddiesData.data || []) {
    const info = {
      name: buddy.displayName,
      type: 'Gun Buddy',
      icon: buddy.displayIcon || '',
    };
    extraItemsMap[buddy.uuid.toLowerCase()] = info;
    for (const lvl of buddy.levels || []) {
      extraItemsMap[lvl.uuid.toLowerCase()] = {
        name: lvl.displayName || buddy.displayName,
        type: 'Gun Buddy',
        icon: lvl.displayIcon || buddy.displayIcon || '',
      };
    }
  }

  for (const card of cardsData.data || []) {
    extraItemsMap[card.uuid.toLowerCase()] = {
      name: card.displayName,
      type: 'Player Card',
      icon: card.wideArt || card.displayIcon || card.largeArt || '',
    };
  }

  for (const spray of spraysData.data || []) {
    extraItemsMap[spray.uuid.toLowerCase()] = {
      name: spray.displayName,
      type: 'Spray',
      icon: spray.fullTransparentIcon || spray.animationPng || spray.displayIcon || '',
    };
  }

  for (const title of titlesData.data || []) {
    extraItemsMap[title.uuid.toLowerCase()] = {
      name: title.titleText || title.displayName || 'Player Title',
      type: 'Player Title',
      icon: '',
    };
  }

  cache = {
    version: verData.data.riotClientVersion,
    levelToSkinMap,
    bundlesMap,
    extraItemsMap,
    lastUpdated: Date.now(),
  };
  return cache;
}

// Ambil access_token dari Redirect URL atau dari SSID Cookie
async function extractAccessToken(input) {
  const trimmed = input.trim();

  const urlMatch = trimmed.match(/access_token=([^&]+)/);
  if (urlMatch) {
    return urlMatch[1];
  }

  const authUrl =
    'https://auth.riotgames.com/authorize?redirect_uri=https%3A%2F%2Fplayvalorant.com%2Fopt_in&client_id=play-valorant-web-prod&response_type=token%20id_token&nonce=1&scope=account%20openid';

  const res = await fetch(authUrl, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Cookie: `ssid=${trimmed}`,
      'User-Agent': 'RiotClient/63.0.9.4909983.4789131 rso-auth (Windows;10;;Professional, x64)',
    },
  });

  const location = res.headers.get('location') || '';
  const cookieMatch = location.match(/access_token=([^&]+)/);
  if (!cookieMatch) {
    throw new Error('Gagal mengambil token dari SSID. Pastikan SSID valid atau gunakan metode Redirect URL.');
  }
  return cookieMatch[1];
}

function getPuuidFromToken(accessToken) {
  const payloadBase64 = accessToken.split('.')[1];
  const payloadJson = Buffer.from(payloadBase64, 'base64').toString('utf8');
  return JSON.parse(payloadJson).sub;
}

app.post('/api/store', async (req, res) => {
  try {
    const { authInput, region = 'ap' } = req.body;
    if (!authInput) {
      return res.status(400).json({ error: 'Token / Redirect URL / SSID wajib diisi.' });
    }

    const accessToken = await extractAccessToken(authInput);
    const puuid = getPuuidFromToken(accessToken);

    // 1. Ambil Entitlements Token
    const entRes = await fetch('https://entitlements.auth.riotgames.com/api/token/v1', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });

    if (!entRes.ok) {
      throw new Error('Token tidak valid atau sudah kedaluwarsa (expired).');
    }
    const { entitlements_token: entitlementsToken } = await entRes.json();

    // 2. Ambil metadata skin, tier, bundle, kosmetik, & versi client
    const { version, levelToSkinMap, bundlesMap, extraItemsMap } = await getValorantMeta();

    const riotHeaders = {
      Authorization: `Bearer ${accessToken}`,
      'X-Riot-Entitlements-JWT': entitlementsToken,
      'X-Riot-ClientPlatform': CLIENT_PLATFORM,
      'X-Riot-ClientVersion': version,
      'Content-Type': 'application/json',
    };

    // 3. Panggil Storefront, Owned Skins (Entitlements), dan Katalog Harga (Offers) secara paralel
    const [storeRes, ownedRes, offersRes] = await Promise.all([
      fetch(`https://pd.${region}.a.pvp.net/store/v3/storefront/${puuid}`, {
        method: 'POST',
        headers: riotHeaders,
        body: JSON.stringify({}),
      }),
      fetch(`https://pd.${region}.a.pvp.net/store/v1/entitlements/${puuid}/${SKIN_LEVEL_ITEM_TYPE_ID}`, {
        method: 'GET',
        headers: riotHeaders,
      }),
      fetch(`https://pd.${region}.a.pvp.net/store/v1/offers/`, {
        method: 'GET',
        headers: riotHeaders,
      }),
    ]);

    if (!storeRes.ok) {
      throw new Error(`Riot Store API error (${storeRes.status}). Cek apakah region akunmu sudah benar.`);
    }

    const storeData = await storeRes.json();

    // Format Featured Bundles
    const featuredBundleSection = storeData.FeaturedBundle || {};
    const rawBundles =
      Array.isArray(featuredBundleSection.Bundles) && featuredBundleSection.Bundles.length > 0
        ? featuredBundleSection.Bundles
        : featuredBundleSection.Bundle
          ? [featuredBundleSection.Bundle]
          : [];

    const bundles = rawBundles.map((bundle) => {
      const assetId = (bundle.DataAssetID || '').toLowerCase();
      const bundleMeta = bundlesMap[assetId] || {
        name: 'Featured Bundle',
        subText: '',
        description: '',
        displayIcon: '',
        verticalPromoImage: '',
      };

      const items = (bundle.Items || []).map((entry) => {
        const itemId = (entry.Item && entry.Item.ItemID ? entry.Item.ItemID : '').toLowerCase();
        const skinMeta = levelToSkinMap[itemId];
        const extraMeta = extraItemsMap[itemId];

        if (skinMeta) {
          return {
            id: itemId,
            name: skinMeta.name,
            type: skinMeta.weaponName,
            isSkin: true,
            icon: skinMeta.icon,
            video: skinMeta.video,
            tier: skinMeta.tier,
            basePrice: entry.BasePrice || 0,
            discountedPrice: entry.DiscountedPrice ?? entry.BasePrice ?? 0,
            discountPercent: Math.round((entry.DiscountPercent || 0) * 100),
            isPromoItem: Boolean(entry.IsPromoItem),
          };
        }

        return {
          id: itemId,
          name: extraMeta ? extraMeta.name : 'Bundle Item',
          type: extraMeta ? extraMeta.type : 'Kosmetik',
          isSkin: false,
          icon: extraMeta ? extraMeta.icon : '',
          video: null,
          tier: null,
          basePrice: entry.BasePrice || 0,
          discountedPrice: entry.DiscountedPrice ?? entry.BasePrice ?? 0,
          discountPercent: Math.round((entry.DiscountPercent || 0) * 100),
          isPromoItem: Boolean(entry.IsPromoItem),
        };
      });

      // Urutkan agar skin senjata muncul di depan, lalu kosmetik lain
      items.sort((a, b) => Number(b.isSkin) - Number(a.isSkin) || b.basePrice - a.basePrice);

      const fallbackBaseTotal = items.reduce((sum, i) => sum + i.basePrice, 0);
      const fallbackDiscountTotal = items.reduce((sum, i) => sum + i.discountedPrice, 0);

      const totalBasePrice =
        (bundle.TotalBaseCost && bundle.TotalBaseCost[VP_CURRENCY_ID]) || fallbackBaseTotal;
      const totalDiscountedPrice =
        (bundle.TotalDiscountedCost && bundle.TotalDiscountedCost[VP_CURRENCY_ID]) ?? fallbackDiscountTotal;

      return {
        id: bundle.ID || assetId,
        uuid: assetId,
        name: bundleMeta.name,
        subText: bundleMeta.subText,
        displayIcon: bundleMeta.displayIcon,
        remainingSeconds:
          bundle.DurationRemainingInSeconds ??
          featuredBundleSection.BundleRemainingDurationInSeconds ??
          0,
        totalBasePrice,
        totalDiscountedPrice,
        wholesaleOnly: Boolean(bundle.WholesaleOnly),
        items,
      };
    });

    // Format Daily Store
    const panel = storeData.SkinsPanelLayout;
    const dailyOffers = (panel.SingleItemStoreOffers || []).map((offer) => {
      const skinId = offer.OfferID.toLowerCase();
      const meta = levelToSkinMap[skinId] || { name: 'Unknown Skin', icon: '', video: null, tier: null };
      return {
        id: skinId,
        name: meta.name,
        icon: meta.icon,
        video: meta.video,
        tier: meta.tier,
        price: offer.Cost ? offer.Cost[VP_CURRENCY_ID] : 0,
      };
    });

    // Format Night Market
    let nightMarket = null;
    if (storeData.BonusStore && storeData.BonusStore.BonusStoreOffers) {
      nightMarket = {
        remainingSeconds: storeData.BonusStore.BonusStoreRemainingDurationInSeconds,
        offers: storeData.BonusStore.BonusStoreOffers.map((item) => {
          const skinId = item.Offer.OfferID.toLowerCase();
          const meta = levelToSkinMap[skinId] || { name: 'Unknown Skin', icon: '', video: null, tier: null };
          return {
            name: meta.name,
            icon: meta.icon,
            video: meta.video,
            tier: meta.tier,
            originalPrice: item.Offer.Cost[VP_CURRENCY_ID],
            discountPrice: item.DiscountCosts[VP_CURRENCY_ID],
            discountPercent: item.DiscountPercent,
          };
        }),
      };
    }

    // Format Inventory & Hitung Total VP
    let inventory = { totalSkins: 0, totalVP: 0, pricedSkinsCount: 0, skins: [] };
    if (ownedRes.ok) {
      const ownedData = await ownedRes.json();
      const priceMap = {};

      if (offersRes.ok) {
        const offersData = await offersRes.json();
        for (const offer of offersData.Offers || []) {
          const vpCost = offer.Cost ? offer.Cost[VP_CURRENCY_ID] : 0;
          if (!vpCost) continue;

          if (offer.OfferID) {
            priceMap[offer.OfferID.toLowerCase()] = vpCost;
          }
          for (const reward of offer.Rewards || []) {
            if (reward.ItemID) {
              priceMap[reward.ItemID.toLowerCase()] = vpCost;
            }
          }
        }
      }

      const hasRiotOffers = Object.keys(priceMap).length > 0;
      const TIER_FALLBACK_VP = {
        Select: { gun: 875, melee: 1750 },
        Deluxe: { gun: 1275, melee: 2550 },
        Premium: { gun: 1775, melee: 3550 },
        Exclusive: { gun: 2175, melee: 4350 },
        Ultra: { gun: 2475, melee: 4950 },
      };

      const seenSkins = new Set();
      const ownedSkins = [];
      let totalVP = 0;
      let pricedSkinsCount = 0;

      for (const item of ownedData.Entitlements || []) {
        const itemId = item.ItemID.toLowerCase();
        const skin = levelToSkinMap[itemId];
        if (!skin || seenSkins.has(skin.skinUuid)) continue;
        if (skin.name.startsWith('Standard ')) continue;

        seenSkins.add(skin.skinUuid);

        // 1. Cek harga asli dari katalog Riot Offers
        let price = priceMap[skin.baseLevelUuid] || priceMap[itemId] || 0;

        // 2. Fallback: jika Riot Offers gagal/kosong, hitung estimasi dari Grade/Tier
        if (price === 0 && !hasRiotOffers && TIER_FALLBACK_VP[skin.tier.name]) {
          const isMelee = skin.weaponName.toLowerCase() === 'melee';
          price = isMelee
            ? TIER_FALLBACK_VP[skin.tier.name].melee
            : TIER_FALLBACK_VP[skin.tier.name].gun;
        }

        if (price > 0) {
          totalVP += price;
          pricedSkinsCount++;
        }

        ownedSkins.push({
          id: skin.skinUuid,
          name: skin.name,
          weaponName: skin.weaponName,
          icon: skin.icon,
          video: skin.video,
          price,
          tier: skin.tier,
        });
      }

      // Default sort: Grade tertinggi lalu harga tertinggi
      ownedSkins.sort((a, b) => b.tier.rank - a.tier.rank || b.price - a.price);

      inventory = {
        totalSkins: ownedSkins.length,
        totalVP,
        pricedSkinsCount,
        skins: ownedSkins,
      };
    }

    res.json({
      remainingSeconds: panel.SingleItemOffersRemainingDurationInSeconds,
      bundles,
      dailyOffers,
      nightMarket,
      inventory,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Terjadi kesalahan pada server.' });
  }
});

app.listen(PORT, () => {
  console.log(`Valorant Store Checker berjalan di http://localhost:${PORT}`);
});
