import express from "express";
import cors from "cors";
import { Client, GatewayIntentBits, ChannelType, PermissionFlagsBits, EmbedBuilder } from "discord.js";

const app = express();
app.use(cors());
app.use(express.json());

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID;
const DETAILS_CATEGORY_ID = process.env.DISCORD_DETAILS_CATEGORY_ID || "1574577442847330395";
const APPROVED_ROLE_ID = process.env.DISCORD_APPROVED_ROLE_ID || null;
const STAFF_ROLE_ID = "1577108233825296504";

const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers]
});

client.once("ready", () => {
    console.log(`Bot aktif: ${client.user.tag}`);
});

app.post("/api/create-order-channel", async (req, res) => {
    try {
        const { code, buyerDiscordId, paymentMethod, route, serverQueue, mode, roleChamp, options, price } = req.body;

        if (!code || !/^\d{17,20}$/.test(String(buyerDiscordId || ""))) {
            return res.status(400).json({ ok: false, error: "Geçersiz sipariş kodu veya Discord ID" });
        }

        const guild = await client.guilds.fetch(GUILD_ID);

        let member = null;
        try {
            member = await guild.members.fetch(buyerDiscordId);
        } catch {
            member = null;
        }

        const permissionOverwrites = [
            {
                id: guild.roles.everyone.id,
                deny: [PermissionFlagsBits.ViewChannel]
            },
            {
                id: client.user.id,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ManageChannels,
                    PermissionFlagsBits.ReadMessageHistory
                ]
            }
        ];

        if (member) {
            permissionOverwrites.push({
                id: member.id,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory
                ]
            });

            if (APPROVED_ROLE_ID) {
                try {
                    await member.roles.add(APPROVED_ROLE_ID);
                } catch (roleErr) {
                    console.error("Rol verilemedi:", roleErr);
                }
            }
        }

        const uniqueSuffix = Date.now().toString().slice(-4);
        const channel = await guild.channels.create({
            name: `siparis-${code.toLowerCase()}-${uniqueSuffix}`,
            type: ChannelType.GuildText,
            parent: DETAILS_CATEGORY_ID,
            permissionOverwrites
        });

        const embed = new EmbedBuilder()
            .setColor(0xa855f7)
            .setTitle(`Sipariş Detayları • ${code}`)
            .addFields(
                { name: "Müşteri", value: `<@${buyerDiscordId}> (\`${buyerDiscordId}\`)`, inline: true },
                { name: "Ödeme Yöntemi", value: paymentMethod || "-", inline: true },
                { name: "Toplam Tutar", value: price || "-", inline: true },
                { name: "Rota", value: route || "-", inline: false },
                { name: "Sunucu / Tür", value: serverQueue || "-", inline: true },
                { name: "Mod & Rol/Şampiyon", value: `${mode || "-"} | ${roleChamp || "-"}`, inline: true },
                {
                    name: "Ek Seçenekler",
                    value: `Flash: ${options?.flash || "-"} | Çevrimdışı: ${options?.offline || "-"} | +1 Win: ${options?.extraWin || "-"} | Yayın: ${options?.stream || "-"} | Öncelik: ${options?.priority || "-"}`,
                    inline: false
                }
            )
            .setTimestamp();

        const introMessage = member
            ? `${member} sipariş detay kanalın oluşturuldu! <@&${STAFF_ROLE_ID}> en kısa sürede seninle ilgilenecek.`
            : `Sipariş oluşturuldu ancak <@${buyerDiscordId}> henüz sunucuda görünmüyor. <@&${STAFF_ROLE_ID}> en kısa sürede ilgilenecektir.`;

        await channel.send({ content: introMessage, embeds: [embed] });

        return res.json({ ok: true, channelId: channel.id });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ ok: false, error: "Kanal oluşturulamadı" });
    }
});

client.login(BOT_TOKEN);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Bot sunucusu dinleniyor: ${PORT}`));