import express from "express";
import cors from "cors";
import {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  PermissionFlagsBits,
  ChannelType,
} from "discord.js";

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;

const DISCORD_BOT_TOKEN = (process.env.DISCORD_BOT_TOKEN || "").trim();
const GUILD_ID = (process.env.DISCORD_GUILD_ID || "1574572802802057348").trim();
const DETAILS_CATEGORY_ID = (
  process.env.DISCORD_DETAILS_CATEGORY_ID || "1574577442847330395"
).trim();
const APPROVED_ROLE_ID = (
  process.env.DISCORD_APPROVED_ROLE_ID || "1574575575643717813"
).trim();
const STAFF_ROLE_ID = (
  process.env.DISCORD_STAFF_ROLE_ID || "1577108233825296504"
).trim();

if (!DISCORD_BOT_TOKEN) {
  console.error("HATA: DISCORD_BOT_TOKEN ortam değişkeni tanımlı değil veya boş.");
  process.exit(1);
}

let client = createDiscordClient();
let loginInFlight = null;

function createDiscordClient() {
  const c = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  c.once("clientReady", () => {
    console.log(`Bot aktif: ${c.user.tag} (${c.user.id})`);
  });

  c.on("error", (err) => {
    console.error("Discord client hatası:", err?.message || err);
  });

  c.on("shardDisconnect", (event, shardId) => {
    console.warn(`Shard ${shardId} bağlantısı koptu. Kod: ${event?.code}`);
  });

  c.on("invalidated", () => {
    console.error("HATA: Discord bot tokeni geçersiz veya iptal edilmiş (invalidated).");
  });

  return c;
}

async function loginDiscordWithTimeout(timeoutMs = 10000) {
  if (client.isReady()) return client;

  if (loginInFlight) {
    return loginInFlight;
  }

  loginInFlight = (async () => {
    try {
      try {
        await client.destroy();
      } catch (_) {}

      client = createDiscordClient();
      console.log("Discord botuna giriş yapılıyor...");

      const loginPromise = client.login(DISCORD_BOT_TOKEN);
      const readyPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Discord bağlantısı ${timeoutMs}ms içinde tamamlanamadı.`));
        }, timeoutMs);

        client.once("clientReady", () => {
          clearTimeout(timer);
          resolve();
        });
      });

      await Promise.all([loginPromise, readyPromise]);
      return client;
    } catch (err) {
      console.error("Discord giriş hatası:", err?.message || err);
      throw err;
    } finally {
      loginInFlight = null;
    }
  })();

  return loginInFlight;
}

function toYesNo(val) {
  if (typeof val === "boolean") return val ? "Evet" : "Hayır";
  const str = String(val ?? "").trim().toLowerCase();
  if (["evet", "yes", "true", "1", "aktif", "açık"].includes(str)) return "Evet";
  return "Hayır";
}

function formatOptionsText(options = {}) {
  const flash = options.flash || "D";
  const offline = toYesNo(options.offline);
  const extraWin = toYesNo(options.extraWin);
  const stream = toYesNo(options.stream);
  const priority = toYesNo(options.priority);

  return [
    `**Flash:** ${flash}`,
    `**Çevrimdışı:** ${offline}`,
    `**+1 Win:** ${extraWin}`,
    `**Yayın:** ${stream}`,
    `**Öncelik:** ${priority}`,
  ].join(" • ");
}

function formatChampionsText(order = {}) {
  if (Array.isArray(order.champions) && order.champions.length > 0) {
    return order.champions.slice(0, 4).join(", ");
  }
  return order.champion || "Fark Etmez";
}

app.get("/", (req, res) => {
  res.status(200).json({
    ok: true,
    service: "ReBoosterLoL Sipariş Botu Aktif",
    botReady: Boolean(client?.isReady()),
    botTag: client?.user?.tag || null,
  });
});

app.post("/api/create-order-channel", async (req, res) => {
  try {
    const {
      orderCode = `RBL-${Math.floor(1000 + Math.random() * 9000)}`,
      discordUserId,
      paymentMethod = "IBAN / Havale & EFT",
      totalPrice = "0 TL",
      route = "Belirtilmedi",
      server = "Turkey",
      queueType = "Tekli Çiftli",
      role = "Fark Etmez",
      options = {},
      champions = [],
      champion,
      hideChannelFromCustomer = false,
    } = req.body || {};

    console.log("Sipariş isteği geldi:", { orderCode, discordUserId });

    if (!discordUserId || !/^\d{17,20}$/.test(String(discordUserId).trim())) {
      return res.status(400).json({
        ok: false,
        error: "Geçerli bir 17-20 haneli Discord kullanıcı ID girilmelidir.",
      });
    }

    const activeClient = await loginDiscordWithTimeout(10000);

    const cleanUserId = String(discordUserId).trim();
    const guild = await activeClient.guilds.fetch(GUILD_ID);
    const member = await guild.members.fetch(cleanUserId).catch(() => null);

    if (!member) {
      console.warn("Kullanıcı sunucuda bulunamadı:", cleanUserId);
      return res.status(404).json({
        ok: false,
        error:
          "Kullanıcı Discord sunucusunda bulunamadı. Önce sunucuya katıldığından emin olun.",
      });
    }

    if (APPROVED_ROLE_ID) {
      await member.roles.add(APPROVED_ROLE_ID).catch((err) => {
        console.warn("Onay rolü verilemedi:", err.message);
      });
    }

    const safeCodeSlug = String(orderCode)
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "");
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const channelName = `siparis-${safeCodeSlug}-${randomSuffix}`;

    const createPayload = {
      name: channelName,
      type: ChannelType.GuildText,
    };

    if (DETAILS_CATEGORY_ID && /^\d{17,20}$/.test(DETAILS_CATEGORY_ID)) {
      createPayload.parent = DETAILS_CATEGORY_ID;
    }

    const channel = await guild.channels.create(createPayload);

    const overwrites = [
      {
        id: guild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel],
      },
      {
        id: cleanUserId,
        allow: hideChannelFromCustomer
          ? []
          : [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
            ],
        deny: hideChannelFromCustomer ? [PermissionFlagsBits.ViewChannel] : [],
      },
    ];

    if (activeClient.user?.id) {
      overwrites.push({
        id: activeClient.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageRoles,
        ],
      });
    }

    if (STAFF_ROLE_ID && /^\d{17,20}$/.test(STAFF_ROLE_ID)) {
      overwrites.push({
        id: STAFF_ROLE_ID,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      });
    }

    await channel.permissionOverwrites.set(overwrites).catch((err) => {
      console.warn("Kanal izinleri ayarlanırken uyarı:", err.message);
    });

    const championsText = formatChampionsText({ champions, champion });
    const optionsText = formatOptionsText(options);
    const staffMention = STAFF_ROLE_ID ? `<@&${STAFF_ROLE_ID}>` : "Yetkili";

    const orderEmbed = new EmbedBuilder()
      .setColor(0x7c3aed)
      .setTitle(`Sipariş Detayları • ${orderCode}`)
      .addFields(
        {
          name: "Müşteri",
          value: `<@${cleanUserId}> (\`${cleanUserId}\`)`,
          inline: true,
        },
        {
          name: "Ödeme Yöntemi",
          value: `\`${paymentMethod}\``,
          inline: true,
        },
        {
          name: "Toplam Tutar",
          value: `**${totalPrice}**`,
          inline: true,
        },
        {
          name: "Rota",
          value: `**${route}**`,
          inline: false,
        },
        {
          name: "Sunucu / Tür",
          value: `${server} • ${queueType}`,
          inline: true,
        },
        {
          name: "Rol & Şampiyon",
          value: `${role} • ${championsText}`,
          inline: true,
        },
        {
          name: "Ek Seçenekler",
          value: optionsText,
          inline: false,
        }
      )
      .setFooter({ text: `ReBoosterLoL • Sipariş Kodu: ${orderCode}` })
      .setTimestamp();

    await channel.send({
      content: `${staffMention} • <@${cleanUserId}> için **${orderCode}** kodlu sipariş kanalını açtı. Ödeme kontrolü ve detaylar için buradan devam edebilirsiniz.`,
      embeds: [orderEmbed],
    });

    console.log(`Yeni sipariş kanalı oluşturuldu: #${channel.name} (${orderCode})`);

    return res.status(200).json({
      ok: true,
      orderCode,
      channelId: channel.id,
      channelName: channel.name,
    });
  } catch (error) {
    console.error("Sipariş kanalı oluşturma hatası:", error?.message || error);
    return res.status(500).json({
      ok: false,
      error: error?.message || "Sipariş kanalı oluşturulurken bir hata oluştu.",
    });
  }
});

app.listen(PORT, () => {
  console.log(`Bot sunucusu dinleniyor: ${PORT}`);
  loginDiscordWithTimeout(10000).catch(() => {});
});
