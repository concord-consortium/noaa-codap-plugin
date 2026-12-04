import { getAllItems } from "@concord-consortium/codap-plugin-api";
import { createStationsDataset } from "./codapHelpers";
import { kStationsDatasetName } from "../constants";
import { IWeatherStation } from "../types";

// In-memory stand-in for CODAP. Like CODAP, creating a dataset or collection that already
// exists still reports success, which is how repeat calls used to pile up duplicate stations.
jest.mock("@concord-consortium/codap-plugin-api", () => {
  const datasets: Record<string, Array<{ id: number, values: Record<string, any> }>> = {};
  let nextId = 1;
  const datasetName = (resource: string) => resource.match(/^dataContext\[([^\]]+)\]/)?.[1] ?? "";

  const sendRequest = jest.fn(async ({ action, resource }: { action: string, resource: string }) => {
    const name = datasetName(resource);
    if (action === "delete" && resource.endsWith(".allCases") && datasets[name]) {
      datasets[name] = [];
      return { success: true };
    }
    return { success: false };
  });

  return {
    codapInterface: { sendRequest },
    createDataContext: jest.fn(async (name: string) => {
      datasets[name] = datasets[name] ?? [];
      return { success: true };
    }),
    createNewCollection: jest.fn(async () => ({ success: true })),
    createItems: jest.fn(async (name: string, items: Record<string, any>[]) => {
      const created = items.map(values => ({ id: nextId++, values: { ...values } }));
      datasets[name].push(...created);
      return { success: true, itemIDs: created.map(item => item.id) };
    }),
    getItemCount: jest.fn(async (name: string) =>
      datasets[name] ? { success: true, values: datasets[name].length } : { success: false }),
    getAllItems: jest.fn(async (name: string) => ({ success: true, values: datasets[name] ?? [] })),
    __reset: () => {
      Object.keys(datasets).forEach(key => delete datasets[key]);
      nextId = 1;
    }
  };
});

const makeStation = (name: string): IWeatherStation => ({
  name,
  ICAO: name,
  mindate: "1950-01-01",
  maxdate: "present",
  latitude: 42,
  longitude: -71,
  elevation: 100,
  isdID: `${name}-isd`,
  ghcndID: `${name}-ghcnd`
} as unknown as IWeatherStation);

const stations = ["BOS", "ORD", "SFO"].map(makeStation);

const stationNames = async () => {
  const result = await getAllItems(kStationsDatasetName);
  return result.values.map((item: any) => item.values.name);
};

describe("createStationsDataset", () => {
  beforeEach(() => {
    jest.requireMock("@concord-consortium/codap-plugin-api").__reset();
  });

  it("creates one case per station", async () => {
    await createStationsDataset(stations);
    expect(await stationNames()).toEqual(["BOS", "ORD", "SFO"]);
  });

  it("does not duplicate stations when called multiple times", async () => {
    await createStationsDataset(stations);
    await createStationsDataset(stations);
    await createStationsDataset(stations);
    expect(await stationNames()).toEqual(["BOS", "ORD", "SFO"]);
  });

  it("replaces a dataset that already has the wrong number of stations", async () => {
    // e.g. a document saved before the fix, holding two copies of the station list
    const { createDataContext, createItems } = jest.requireMock("@concord-consortium/codap-plugin-api");
    await createDataContext(kStationsDatasetName);
    await createItems(kStationsDatasetName, [...stations, ...stations]);
    expect(await stationNames()).toHaveLength(6);

    await createStationsDataset(stations);
    expect(await stationNames()).toEqual(["BOS", "ORD", "SFO"]);
  });
});
