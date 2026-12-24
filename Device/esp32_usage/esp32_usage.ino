#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

#include "config.h"

const unsigned long INTERVAL_MS = 15UL * 60UL * 1000UL;  // Poll every 15 minutes.

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) delay(500);
}

void fetchUsage() {
  connectWiFi();
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi connection failed");
    return;
  }

  WiFiClientSecure client;
  client.setInsecure();  // TLS certificate verification is disabled; see README limitations.

  HTTPClient http;
  if (!http.begin(client, URL)) return;
  http.setAuthorization("esp32", DEVICE_KEY);
  http.setTimeout(120000);  // Allow for the OTP wait (up to 88 seconds) and login requests.

  int code = http.GET();
  if (code == 200) {
    Serial.println(http.getString());
  } else {
    Serial.printf("HTTP %d\n", code);
    if (code > 0) Serial.println(http.getString());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  fetchUsage();
}

void loop() {
  static unsigned long last = millis();
  if (millis() - last >= INTERVAL_MS) {
    last = millis();
    fetchUsage();
  }
}
