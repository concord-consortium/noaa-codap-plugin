# CODAP NOAA Weather Plugin

## Building
```
% npm install
% npm run build
```

## Updating the Station Dataset

The station dataset starts with a filtered, merged view of the NOAA ISD
(Integrated Station Data) data set, to which it adds correlated GHCN (Global
Historical Climatology Network) ids. To regenerate this data:
```shell script
# fetch the current ISD dataset
./bin/noaa-get-isd-weather-stations > /tmp/hourly-weather-stations.json

# fetch the current GHCN station data
./bin/noaa-cdo-station-list-all > /tmp/cdo-station-list.json

# create a merged dataset
./bin/noaa-merge-station-data /tmp/hourly-weather-stations.json \
    /tmp/cdo-station-list.json > assets/data/weather-stations.json
```
*Important*: The second script, noaa-cdo-station-list-all, requires an access token.
This can be obtained for no cost from https://www.ncdc.noaa.gov/cdo-web/webservices/v2.
Once obtained, this token should be placed in a text file named, .noaa_rc, in
the current working directory or your home directory.
Like:
```shell script
CDO_TOKEN=[your token]
```

Execution of these scripts requires the following programs to be present in your
shell execution environment:
* curl (standard on Macs)
* jq (available through Homebrew on Macs)
* csvtojson (available through NPM)
* node

## NOAA APIs

This plugin uses various NOAA APIs and resources, both for preparing static
datasets the plugin relies on and, at runtime, to fetch historical weather data.

### Links

The following URLs describe the NCEI API's in use by this plugin.

* https://www.ncei.noaa.gov/support/access-data-service-api-user-documentation

  This document describes the basic NOAA Data Access API. It is a basically
  unrestricted API that does not require an API key. Here is a typical request:

    ```
    https://www.ncei.noaa.gov/access/services/data/v1\
      ?dataset=daily-summaries&stations=USW00014755\
      &startDate=2020-08-01&endDate=2020-09-01\
     &format=json&dataTypes=TMAX,TMIN&units=metric
   ```
   * Query parameters
      * **dataset**: the dataset we are requesting: 'daily-summaries' or 'global-summary-of-the-month'
      * **stations**: a station identifier: the particular scheme depends on the dataset
      * **startDate, endDate**: must be in yyyy-mm-dd format
      * **format**: we request 'json', but 'csv' is also available
      * **units**: 'metric' or 'standard'
      * **dataTypes**: basically properties. Dependent on dataset

* https://www.ncei.noaa.gov/access/services/support/v3/datasets/{dataset-name}.json

  Returns information about particular dataset, including supported datatypes.

* https://www1.ncdc.noaa.gov/pub/data/noaa/isd-history.csv

  Returns a historic list of weather stations in the Integrated Surface Data set.
  These stations contribute to the Hourly dataset.
  The list is updated regularly.

### Docs

The following documents are included within this codeline and may provide
helpful background.

* docs/isd-format-document.pdf

  This is a NOAA document describing the Integrated Surface Data File Format.
  It is applicable to Hourly data format, though not directly to the CSV or JSON versions.
  It describes a flat file format where each row is an observation. There is a
  portion with required elements at fixed character positions and a portion with
  keyed optional properties, I believe separated by spaces.

* docs/CSV_HELP.pdf

  How to understand ISD Format conversion to CSV file format. Somewhat helpful.

## Deployment

S3 deployment is handled by GitHub Actions using OIDC for AWS authentication. See [deploy-setup.md in starter-projects](https://github.com/concord-consortium/starter-projects/blob/main/doc/deploy-setup.md) for how the AWS side is set up, and [docs/deploy.md](docs/deploy.md) for how deploys work in this repo.

### Releasing a new version

CODAP doesn't load this plugin from models-resources. It loads `/codap-resources/plugins/noaa-codap-plugin/index.html`, relative to the CODAP host. The CODAP hosts serve that path from the separate `codap-resources` bucket, so the plugin has the same origin as CODAP. A release therefore has two parts: publishing the build from this repo, then copying it to codap-resources by hand.

1. Open a release PR that bumps the version. On a new branch, run `npm version X.Y.Z --no-git-tag-version`, which updates `package.json` and `package-lock.json`, and set `kVersion` in `src/components/App.tsx` to match. Merge the PR into `main` after review and CI pass.

2. Tag the merge commit and push the tag:

   ```
   git tag -a vX.Y.Z -m "Version vX.Y.Z"
   git push origin vX.Y.Z
   ```

   CI deploys the build to `https://models-resources.concord.org/noaa-codap-plugin/version/vX.Y.Z/`.

3. Test that build in CODAP. With `di-override`, CODAP loads any plugin whose URL contains `noaa-codap-plugin` from the `di` URL instead, both from the Plugins menu and in saved documents:

   ```
   https://codap.concord.org/app/?di-override=noaa-codap-plugin&di=https://models-resources.concord.org/noaa-codap-plugin/version/vX.Y.Z/index.html
   ```

   CODAP shows the plugin's version on the left of its title bar.

4. Run the Release workflow (Actions → Release → Run workflow) with the tag, including the `v`. It copies the version's `index-top.html` to the top-level `index.html`, so that https://models-resources.concord.org/noaa-codap-plugin/ serves the new version. This doesn't change what CODAP loads.

5. Create a GitHub release for the tag, named like the earlier ones, e.g. "Version X.Y.Z - Released December 9, 2026".

6. Copy the build to codap-resources. You'll need your own AWS credentials, with write access to `codap-resources` and permission to create CloudFront invalidations. The repo's deploy role can only write to models-resources.

   Copy from the versioned folder, not the top level. The versioned `index.html` uses relative paths, but `index-top.html` refers to files under `version/vX.Y.Z/`.

   ```
   SRC=s3://models-resources/noaa-codap-plugin/version/vX.Y.Z/
   DEST=s3://codap-resources/plugins/noaa-codap-plugin/
   aws s3 sync $SRC $DEST --acl public-read --size-only --exclude "index-top.html" --dryrun
   aws s3 sync $SRC $DEST --acl public-read --size-only --exclude "index-top.html"
   aws s3 cp ${SRC}index.html ${DEST}index.html --acl public-read \
     --cache-control "no-cache" --content-type text/html --metadata-directive REPLACE
   ```

   Copy `index.html` explicitly. It's usually the same size from one version to the next, so `--size-only` skips it even though it refers to a new bundle. `no-cache` makes browsers check for a new version each time they load it.

7. Invalidate the plugin's path on the three CloudFront distributions that serve codap-resources:

   ```
   for d in E1RS9TZVZBEEEC E7WVRGISCR2VR E26XOJN7T3CJO; do
     aws cloudfront create-invalidation --distribution-id $d --paths "/plugins/noaa-codap-plugin/*"
   done
   ```

   Use `/plugins/...`, not `/codap-resources/plugins/...`. The CODAP hosts strip the `/codap-resources` prefix before caching, so an invalidation that includes it matches nothing and still reports success.

   When the invalidations complete, check that `https://codap.concord.org/codap-resources/plugins/noaa-codap-plugin/index.html` and the same path on codap3.concord.org refer to the new bundle.

8. In CODAP (https://codap.concord.org/app/), open Plugins → Getting Data → NOAA Weather and check that the title bar shows the new version.

To roll back, copy the previous version's `index.html` as in step 6, then invalidate again as in step 7. The previous version's bundle is still in codap-resources, because the sync doesn't delete anything.

The `/codap-resources` skill in the CODAP repo describes the bucket and its CloudFront distributions in more detail.
