import express from "express";
import cors from "cors";
import {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  PermissionFlagsBits,
  ChannelType,
  REST,
  Routes,
  SlashCommandBuilder,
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
const SITE_URL = (
  process.env.SITE_URL || "https://rebooster.onrender.com"
).trim();

if (!DISCORD_BOT_TOKEN) {
  console.error("HATA: DISCORD_BOT_TOKEN ortam değişkeni tanımlı değil veya boş.");
  process.exit(1);
}

const slashCommands = [
  new SlashCommandBuilder()
    .setName("site")
    .setDescription("ReBoosterLoL sipariş ve ana sayfa bağlantısını gösterir")
    .toJSON(),
];

let registeredForKey = null;

async function registerSlashCommands(botClient) {
  const appId = botClient?.user?.id;
  if (!appId || !DISCORD_BOT_TOKEN) return;

  const key = `${appId}:${GUILD_ID || "global"}`;
  if (registeredForKey === key) return;

  const rest = new REST({ version: "10" }).setToken(DISCORD_BOT_TOKEN);

  try {
    if (GUILD_ID && /^\d{17,20}$/.test(GUILD_ID)) {
      await rest.put(
        Routes.applicationGuildCommands(appId, GUILD_ID),
        { body: slashCommands }
      );
    }
    await rest.put(
      Routes.applicationCommands(appId),
      { body: slashCommands }
    );
    registeredForKey = key;
    console.log("/site slash komutu kaydedildi.");
  } catch (err) {
    console.error("/site slash komutu kaydedilemedi:", err?.message || err);
  }
}

let client = null;
let loginInFlight = null;
let reconnectTimer = null;
let readyFiredForCurrentClient = false;

function scheduleReconnect(delayMs = 5000) {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    if (!client?.isReady()) {
      await ensureDiscordLogin().catch(() => {});
    }
  }, delayMs);
}

function createDiscordClient() {
  readyFiredForCurrentClient = false;

  const c = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  const onReadyHandler = async () => {
    if (readyFiredForCurrentClient) return;
    readyFiredForCurrentClient = true;
    console.log(`Bot aktif: ${c.user.tag} (${c.user.id})`);
    await registerSlashCommands(c);
  };

  c.once("clientReady", onReadyHandler);
  c.once("ready", onReadyHandler);

  c.on("interactionCreate", async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === "site") {
      try {
        await interaction.reply({
          content: `🌐 **ReBoosterLoL Web Sitesi:** [Sipariş & Ana Sayfa](${SITE_URL})\n${SITE_URL}`,
        });
      } catch (err) {
        console.error("/site komutu yanıtlanırken hata:", err?.message || err);
      }
    }
  });

  c.on("error", (err) => {
    console.error("Discord client hatası:", err?.message || err);
    scheduleReconnect(5000);
  });

  c.on("shardError", (err, shardId) => {
    console.error(`Shard ${shardId} hatası:`, err?.message || err);
    scheduleReconnect(5000);
  });

  c.on("shardDisconnect", (event, shardId) => {
    console.warn(`Shard ${shardId} bağlantısı koptu. Kod: ${event?.code}`);
    if (event?.code !== 1000) {
      scheduleReconnect(5000);
    }
  });

  c.on("invalidated", () => {
    console.error("HATA: Discord bot tokeni geçersiz veya iptal edilmiş (invalidated).");
  });

  return c;
}

function loginWithTimeout(botClient, token, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Discord giriş zaman aşımına uğradı (${timeoutMs}ms)`));
    }, timeoutMs);

    botClient
      .login(token)
      .then((res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function ensureDiscordLogin() {
  if (client?.isReady()) return client;

  if (loginInFlight) {
    return loginInFlight;
  }

  loginInFlight = (async () => {
    try {
      if (client) {
        try {
          client.destroy();
        } catch {}
      }
      client = createDiscordClient();
      console.log("Discord botuna giriş yapılıyor...");
      await loginWithTimeout(client, DISCORD_BOT_TOKEN, 15000);
      if (client.isReady() && !readyFiredForCurrentClient) {
        readyFiredForCurrentClient = true;
        console.log(`Bot aktif: ${client.user.tag} (${client.user.id})`);
        await registerSlashCommands(client);
      }
      return client;
    } catch (err) {
      console.error("Discord giriş hatası:", err?.message || err);
      try {
        client?.destroy();
      } catch {}
      scheduleReconnect(6000);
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

    const activeClient = await ensureDiscordLogin();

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
  ensureDiscordLogin().catch(() => {});
});
