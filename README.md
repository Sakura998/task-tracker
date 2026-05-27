# Task Tracker - Render Deployment Guide

## Quick Deploy Steps

### 1. Push to GitHub
```bash
cd task-tracker
git init
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR_USERNAME/task-tracker.git
git push -u origin main
```

### 2. Deploy to Render
1. Go to https://render.com and sign up (free, GitHub login)
2. Click "New" → "Web Service"
3. Connect your GitHub repo
4. Settings:
   - **Name**: task-tracker
   - **Environment**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
   - **Instance Type**: Free
5. Click "Create Web Service"
6. Wait for deploy (about 2-3 minutes)
7. Copy the URL (like https://task-tracker-xxxx.onrender.com)

### 3. Add Persistent Disk (for data)
1. Go to your service settings on Render
2. Scroll down to "Storage" → "Add Disk"
3. Set mount path: `/opt/render`
4. Set size: 1 GB (free tier allows up to 100MB)

### 4. Share with colleagues
Send the Render URL to your team. They can access it from anywhere!

## Important Notes
- Free tier: service sleeps after 15min of inactivity, takes ~30sec to wake up
- Data persists with the persistent disk
- No firewall issues - it's on the public internet
