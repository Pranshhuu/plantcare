
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { Resend } = require("resend");

const app = express();
const PORT = process.env.PORT || 5050;

const resend = new Resend(process.env.RESEND_API_KEY);

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "plantcare.json");

app.use(cors());
app.use(express.json({ limit: "10mb" }));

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

    // Keep only the fields required by the reminder system.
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

    // Create the data directory if it doesn't exist.
    await fs.promises.mkdir(DATA_DIR, { recursive: true });

    // Save the latest frontend data.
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
// SEND TEST EMAIL
// ==========================================

app.post("/api/send-test-email", async (req, res) => {
  try {
    if (!process.env.RESEND_API_KEY || !process.env.TEST_EMAIL) {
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
        <div style="font-family: Arial, sans-serif; padding: 24px;">
          <h1 style="color: #20543b;">Welcome to PlantCare 🌱</h1>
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
});
