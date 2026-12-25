import React, {useEffect, useRef, useState} from "react";
import {Alert, AppState, PermissionsAndroid, Platform, Text, TouchableOpacity, View} from "react-native";
import { Pedometer } from "expo-sensors";
import type { BleManager, Device, Subscription } from "react-native-ble-plx";
import { toByteArray } from "base64-js";
import { decodeHeartRate } from "../engine/hr";
import { colors } from "../theme";

const action = {color: colors.mintText, fontWeight: "700" as const, paddingVertical: 12};

export function WalkCounter({base, onSteps, onTracking}: {
  base: number; onSteps: (steps: number) => void; onTracking: (active:boolean) => void;
}) {
  const counter = useRef<ReturnType<typeof Pedometer.watchStepCount> | null>(null);
  const [tracking, setTracking] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const listener = AppState.addEventListener("change", state => {
      if (state !== "background" || !counter.current) return;
      counter.current.remove();
      counter.current = null;
      setTracking(false);
      onTracking(false);
    });
    return () => {
      live.current = false;
      listener.remove();
      counter.current?.remove();
    };
  }, [onTracking]);
  async function toggle() {
    if (counter.current) {
      counter.current.remove();
      counter.current = null;
      setTracking(false);
      onTracking(false);
      return;
    }
    try {
      const permission = await Pedometer.requestPermissionsAsync();
      if (!permission.granted || !(await Pedometer.isAvailableAsync())) {
        throw Error("No step sensor or motion access. You can enter steps manually.");
      }
      if (!live.current || counter.current) return;
      counter.current = Pedometer.watchStepCount(({steps}) => onSteps(base + steps));
      setTracking(true);
      onTracking(true);
    } catch (error) {
      Alert.alert("Step counter unavailable", String(error));
    }
  }
  return <View>
    <TouchableOpacity accessibilityRole="button" onPress={toggle}>
      <Text style={action}>{tracking ? "Stop counting" : "Count steps on this screen"}</Text>
    </TouchableOpacity>
    <Text style={{color:colors.muted}}>Adds new steps while Activity is open. Save before leaving.</Text>
  </View>;
}

async function bluetoothPermission() {
  if (Platform.OS !== "android") return true;
  const permissions = PermissionsAndroid.PERMISSIONS;
  const required = Number(Platform.Version) >= 31
    ? [permissions.BLUETOOTH_SCAN, permissions.BLUETOOTH_CONNECT]
    : [permissions.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(required);
  return required.every(key => result[key] === PermissionsAndroid.RESULTS.GRANTED);
}

const service = "0000180d-0000-1000-8000-00805f9b34fb";
const measurement = "00002a37-0000-1000-8000-00805f9b34fb";

export function HeartSensor({onReading}: {onReading:(bpm:number)=>void}) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [status, setStatus] = useState("");
  const session = useRef<{manager?: BleManager; timer?: ReturnType<typeof setTimeout>;
    subscriptions: Subscription[]; selected?: Device}>({subscriptions: []});

  function close() {
    const old = session.current;
    session.current = {subscriptions: []};
    clearTimeout(old.timer);
    old.subscriptions.forEach(s => s.remove());
    old.manager?.destroy().catch(() => {});
  }
  useEffect(() => () => close(), []);

  function stop(message = "") {
    close();
    setStatus("");
    setDevices([]);
    if (message) Alert.alert("Heart rate sensor", message);
  }

  async function scan() {
    close();
    const active = session.current;
    setStatus("Looking for nearby sensors…");
    try {
      if (!await bluetoothPermission()) throw Error("Allow Bluetooth access or enter BPM manually.");
      if (active !== session.current) return;
      const {BleManager} = await import("react-native-ble-plx");
      if (active !== session.current) return;
      const manager = active.manager = new BleManager();
      let started = false;
      active.timer = setTimeout(() => {
        if (active === session.current) stop("Scan ended. Check that the sensor is awake and try again.");
      }, 30000);
      active.subscriptions.push(manager.onStateChange(state => {
        if (active !== session.current || started) return;
        if (state === "Unknown" || state === "Resetting") return;
        if (state !== "PoweredOn") return stop("Turn on Bluetooth and allow sensor access.");
        started = true;
        manager.startDeviceScan([service], null, (error, device) => {
          if (active !== session.current || active.selected) return;
          if (error) return stop(error.message);
          if (device) setDevices(prev => prev.some(d => d.id === device.id) ? prev : [...prev, device]);
        }).catch(error => { if (active === session.current) stop(String(error)); });
      }, true));
    } catch (error) {
      if (active === session.current) stop(String(error));
    }
  }

  async function connect(sensor: Device) {
    const active = session.current;
    if (active.selected || !active.manager) return;
    active.selected = sensor;
    setDevices([]);
    setStatus("Connecting…");
    try {
      await active.manager.stopDeviceScan();
      if (session.current !== active) return;
      const device = await sensor.connect({timeout:15000});
      if (session.current !== active) return;
      active.subscriptions.push(device.onDisconnected(() => {
        if (active === session.current) stop("Sensor disconnected.");
      }));
      await device.discoverAllServicesAndCharacteristics();
      if (session.current !== active) return;
      clearTimeout(active.timer);
      active.subscriptions.push(device.monitorCharacteristicForService(service, measurement, (error, sample) => {
        if (active !== session.current) return;
        if (error) return stop(error.message);
        if (sample?.value) {
          const bpm = decodeHeartRate(toByteArray(sample.value));
          if (bpm !== null) {
            setStatus("Connected · " + bpm + " BPM");
            onReading(bpm);
          }
        }
      }));
      setStatus("Connected · waiting for readings");
    } catch (error) {
      if (active === session.current) stop(String(error));
    }
  }

  return <View>
    {status ? <Text selectable>{status}</Text> : null}
    {devices.map(d => <TouchableOpacity key={d.id} onPress={() => connect(d)}>
      <Text style={action}>{d.name || d.localName || "Sensor"} · {d.id.slice(-5)}</Text>
    </TouchableOpacity>)}
    <TouchableOpacity accessibilityRole="button" onPress={() => status ? stop() : scan()}>
      <Text style={action}>{status ? "Disconnect / cancel" : "Find Bluetooth heart rate sensor"}</Text>
    </TouchableOpacity>
  </View>;
}
