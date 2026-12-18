const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const CLIENT_PLATFORM =
  'ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9';
const VP_CURRENCY_ID = '85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741';

// Cache sederhana untuk data skin & versi client agar tidak spam API
let cache = {
  version: null,
  skinsMap: null,
  lastUpdated: 0,
};

async function getValorantMeta() {
  const ONE_HOUR = 3600 * 1000;
  if (cache.version && cache.skinsMap && Date.now() - cache.lastUpdated < ONE_HOUR) {
    return cache;
  }

  const [verRes, skinsRes] = await Promise.all([
    fetch('https://valorant-api.com/v1/version'),
    fetch('https://valorant-api.com/v1/weapons/skinlevels'),
  ]);

  const verData = await verRes.json();
  const skinsData = await skinsRes.json();

  const skinsMap = {};
  for (const skin of skinsData.data) {
    skinsMap[skin.uuid.toLowerCase()] = {
      name: skin.displayName,
      icon: skin.displayIcon,
      video: skin.streamedVideo,
    };
  }

  cache = {
    version: verData.data.riotClientVersion,
    skinsMap,
    lastUpdated: Date.now(),
  };
  return cache;
}

// Ambil access_token dari Redirect URL atau dari SSID Cookie
async function extractAccessToken(input) {
  const trimmed = input.trim();

  // Opsi A: Input berupa Redirect URL yang mengandung access_token
  const urlMatch = trimmed.match(/access_token=([^&]+)/);
  if (urlMatch) {
    return urlMatch[1];
  }

  // Opsi B: Input berupa SSID cookie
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

// Decode PUUID langsung dari payload JWT access_token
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

    // 2. Ambil metadata skin & versi client
    const { version, skinsMap } = await getValorantMeta();

    // 3. Panggil Riot Storefront API v3 (POST)
    const storeRes = await fetch(`https://pd.${region}.a.pvp.net/store/v3/storefront/${puuid}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-Riot-Entitlements-JWT': entitlementsToken,
        'X-Riot-ClientPlatform': CLIENT_PLATFORM,
        'X-Riot-ClientVersion': version,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });

    if (!storeRes.ok) {
      throw new Error(`Riot Store API error (${storeRes.status}). Cek apakah region akunmu sudah benar.`);
    }

    const storeData = await storeRes.json();

    // Format Daily Store (4 skin harian)
    const panel = storeData.SkinsPanelLayout;
    const dailyOffers = (panel.SingleItemStoreOffers || []).map((offer) => {
      const skinId = offer.OfferID.toLowerCase();
      const meta = skinsMap[skinId] || { name: 'Unknown Skin', icon: '', video: null };
      return {
        id: skinId,
        name: meta.name,
        icon: meta.icon,
        video: meta.video,
        price: offer.Cost ? offer.Cost[VP_CURRENCY_ID] : 0,
      };
    });

    // Format Night Market (jika sedang aktif)
    let nightMarket = null;
    if (storeData.BonusStore && storeData.BonusStore.BonusStoreOffers) {
      nightMarket = {
        remainingSeconds: storeData.BonusStore.BonusStoreRemainingDurationInSeconds,
        offers: storeData.BonusStore.BonusStoreOffers.map((item) => {
          const skinId = item.Offer.OfferID.toLowerCase();
          const meta = skinsMap[skinId] || { name: 'Unknown Skin', icon: '' };
          return {
            name: meta.name,
            icon: meta.icon,
            originalPrice: item.Offer.Cost[VP_CURRENCY_ID],
            discountPrice: item.DiscountCosts[VP_CURRENCY_ID],
            discountPercent: item.DiscountPercent,
          };
        }),
      };
    }

    res.json({
      remainingSeconds: panel.SingleItemOffersRemainingDurationInSeconds,
      dailyOffers,
      nightMarket,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Terjadi kesalahan pada server.' });
  }
});

app.listen(PORT, () => {
  console.log(`Valorant Store Checker berjalan di http://localhost:${PORT}`);
});