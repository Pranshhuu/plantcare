
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { Resend } = require("resend");

const app = express();
const PORT = process.env.PORT || 5050;

const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "plantcare.json");
const REMINDER_FILE = path.join(DATA_DIR, "sent-reminders.json");

app.use(cors());
app.use(express.json({ limit: "10mb" }));

// ==========================================
// HELPERS
// ==========================================

function todayISO() {
  const now = new Date();

  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function escapeHTML(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function activityDetails(activity) {
  const activities = {
    water: {
      label: "Watering",
      emoji: "💧",
      instruction: "Give your plant the water it needs."
    },
    fertilize: {
      label: "Fertilizing",
      emoji: "🌿",
      instruction: "Check whether your plant is ready for fertilizing."
    },
    prune: {
      label: "Pruning",
      emoji: "✂️",
      instruction: "Check your plant for leaves or stems that need pruning."
    }
  };

  return activities[activity] || {
    label: "Plant care",
    emoji: "🌱",
    instruction: "It's time to take care of your plant."
  };
}

async function readJSON(file, fallback) {
  try {
    const content = await fs.promises.readFile(file, "utf8");
    return JSON.parse(content);
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeJSON(file, data) {
  await fs.promises.mkdir(DATA_DIR, { recursive: true });

  const tempFile = file + ".tmp";

  await fs.promises.writeFile(
    tempFile,
    JSON.stringify(data, null, 2),
    "utf8"
  );

  await fs.promises.rename(tempFile, file);
}

// ==========================================
// MAIN API
// ==========================================

app.get("/", (req, res) => {
  res.json({
    message: "PlantCare API is running 🌱",
    status: "success"
  });
});

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/api/health", (req, res) => {
  res.json({
    status: "healthy",
    service: "PlantCare Backend"
  });
});

// ==========================================
// SYNC PLANTS AND SCHEDULES
// ==========================================

app.post("/api/sync", async (req, res) => {
  try {
    const { plants, schedules } = req.body;

    if (!Array.isArray(plants) || !Array.isArray(schedules)) {
      return res.status(400).json({
        success: false,
        message: "Invalid plant or schedule data."
      });
    }

    const safePlants = plants.map((plant) => ({
      id: plant.id,
      name: plant.name
    }));

    const safeSchedules = schedules.map((schedule) => ({
      id: schedule.id,
      plantId: schedule.plantId,
      activity: schedule.activity,
      nextDue: schedule.nextDue,
      recurring: schedule.recurring,
      intervalDays: schedule.intervalDays,
      active: schedule.active
    }));

    const data = {
      plants: safePlants,
      schedules: safeSchedules,
      lastSynced: new Date().toISOString()
    };

    await fs.promises.mkdir(DATA_DIR, { recursive: true });

    await fs.promises.writeFile(
      DATA_FILE,
      JSON.stringify(data, null, 2),
      "utf8"
    );

    res.json({
      success: true,
      message: "PlantCare data synced successfully!",
      plants: safePlants.length,
      schedules: safeSchedules.length,
      lastSynced: data.lastSynced
    });

  } catch (error) {
    console.error("Sync error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to sync PlantCare data."
    });
  }
});

// ==========================================
// AUTOMATIC EMAIL REMINDERS
// ==========================================

let reminderCheckRunning = false;

async function checkReminders() {
  if (reminderCheckRunning) return;

  reminderCheckRunning = true;

  try {
    if (!process.env.RESEND_API_KEY || !process.env.TEST_EMAIL || !resend) {
      console.warn("[PlantCare] Email configuration missing.");
      return;
    }

    const data = await readJSON(DATA_FILE, {
      plants: [],
      schedules: []
    });

    const reminderState = await readJSON(REMINDER_FILE, {});

    const plants = new Map(
      data.plants.map((plant) => [plant.id, plant])
    );

    const today = todayISO();

    for (const schedule of data.schedules) {
      if (!schedule.active) continue;

      if (
        typeof schedule.nextDue !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(schedule.nextDue) ||
        schedule.nextDue > today
      ) {
        continue;
      }

      const plant = plants.get(schedule.plantId);

      if (!plant) continue;

      // Each schedule occurrence can generate only one reminder.
      const reminderKey = `${schedule.id}:${schedule.nextDue}`;

      if (reminderState[reminderKey]) continue;

      const activity = activityDetails(schedule.activity);

      const plantName = escapeHTML(plant.name);
      const dueDate = escapeHTML(schedule.nextDue);

      console.log(
        `[PlantCare] Sending ${activity.label} reminder for ${plant.name}...`
      );

      try {
        const { data: emailData, error } = await resend.emails.send({
          from: "PlantCare <onboarding@resend.dev>",
          to: [process.env.TEST_EMAIL],
          subject: `${activity.emoji} ${activity.label} reminder for ${plant.name}`,
          html: `
            <div style="font-family:Arial,sans-serif;padding:28px;color:#263b2d;background:#f5f8f3;">
              <div style="max-width:560px;margin:auto;background:white;padding:30px;border-radius:14px;">
                <h1 style="color:#20543b;">PlantCare 🌱</h1>

                <h2>${activity.emoji} Time to care for your ${plantName}!</h2>

                <p>Your scheduled <strong>${activity.label.toLowerCase()}</strong>
                reminder is due.</p>

                <p>${activity.instruction}</p>

                <p><strong>Plant:</strong> ${plantName}</p>
                <p><strong>Due date:</strong> ${dueDate}</p>

                <p>Open PlantCare and mark your task as completed when you're done.</p>

                <p style="color:#64806b;">Happy gardening! 🌿</p>
                <strong>PlantCare Team</strong>
              </div>
            </div>
          `
        });

        if (error) {
          console.error(
            `[PlantCare] Email failed for ${plant.name}:`,
            error.message
          );
          continue;
        }

        // Save only after Resend confirms successful submission.
        reminderState[reminderKey] = {
          scheduleId: schedule.id,
          plantId: schedule.plantId,
          activity: schedule.activity,
          dueDate: schedule.nextDue,
          sentAt: new Date().toISOString(),
          emailId: emailData.id
        };

        await writeJSON(REMINDER_FILE, reminderState);

        console.log(
          `[PlantCare] Reminder email sent for ${plant.name}.`
        );

      } catch (emailError) {
        console.error(
          `[PlantCare] Could not send reminder for ${plant.name}:`,
          emailError.message
        );
      }
    }

  } catch (error) {
    console.error("[PlantCare] Reminder check failed:", error);

  } finally {
    reminderCheckRunning = false;
  }
}

// ==========================================
// SEND TEST EMAIL
// ==========================================

app.post("/api/send-test-email", async (req, res) => {
  try {
    if (!process.env.RESEND_API_KEY || !process.env.TEST_EMAIL || !resend) {
      return res.status(500).json({
        success: false,
        message: "Email configuration is missing."
      });
    }

    const { data, error } = await resend.emails.send({
      from: "PlantCare <onboarding@resend.dev>",
      to: [process.env.TEST_EMAIL],
      subject: "🌱 Welcome to PlantCare!",
      html: `
        <div style="font-family:Arial,sans-serif;padding:24px;">
          <h1 style="color:#20543b;">Welcome to PlantCare 🌱</h1>
          <p>Your email notification system is working!</p>
          <p>You'll be able to receive reminders for:</p>
          <ul>
            <li>💧 Watering your plants</li>
            <li>🌿 Fertilizing your plants</li>
            <li>✂️ Pruning and general plant care</li>
          </ul>
          <p>Happy gardening!</p>
          <strong>PlantCare Team</strong>
        </div>
      `
    });

    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message
      });
    }

    res.json({
      success: true,
      message: "Test email sent successfully!",
      id: data.id
    });

  } catch (error) {
    console.error("Email error:", error);

    res.status(500).json({
      success: false,
      message: "Unable to send email."
    });
  }
});

// ==========================================
// START SERVER
// ==========================================

app.listen(PORT, () => {
  console.log(`PlantCare backend running at http://localhost:${PORT}`);

  // Check immediately when the server starts.
  checkReminders();

  // Then check every 60 seconds.
  setInterval(checkReminders, 60 * 1000);
});
