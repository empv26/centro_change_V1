#!/usr/bin/env python3
"""Verify release image identity. The retired, uncoordinated DEV deployment stays disabled."""

import argparse
import json
import re
import subprocess

# Outdated baseline images that must never be accidentally redeployed without explicit intent
SUPERSEDED_IMAGES = {'cc171-professionals:c2a1e8d'}
DISABLED_DEPLOY = 'Deploy sospeso: il precedente executor DEV non implementa la guardia di rilascio UAT.'


def run_cmd(cmd):
    return subprocess.check_output(cmd, text=True)


def verify_candidate_image(image_ref, expected_digest=None, expected_source_sha=None, allow_superseded=False):
    """Verify that the candidate image exists, matches metadata, and has required labels."""
    if not expected_digest or not expected_source_sha:
        raise ValueError('Full image digest and source SHA are required')
    if not allow_superseded and image_ref in SUPERSEDED_IMAGES:
        raise ValueError(f"Image {image_ref} is marked as SUPERSEDED. Accidental deployment blocked.")

    raw = run_cmd(['docker', 'image', 'inspect', '--', image_ref])
    data = json.loads(raw)
    if not data or not isinstance(data, list):
        raise ValueError(f"Unable to inspect image: {image_ref}")

    inspect_data = data[0]
    image_id = inspect_data.get('Id', '')
    labels = inspect_data.get('Config', {}).get('Labels', {}) or {}

    if labels.get('centrochange.mode') != 'single-stack-full':
        raise ValueError(f"Image mode mismatch: expected 'single-stack-full', found '{labels.get('centrochange.mode')}'")

    source_label = labels.get('centrochange.source', '')
    if not re.fullmatch(r'[0-9a-f]{40}', expected_source_sha) or source_label != expected_source_sha:
        raise ValueError(f"Image source SHA does not match {expected_source_sha}")

    digests = {rd.rsplit('@', 1)[-1] for rd in (inspect_data.get('RepoDigests') or [])}
    digests.add(image_id)
    if not re.fullmatch(r'sha256:[0-9a-f]{64}', expected_digest) or expected_digest not in digests:
        raise ValueError(f"Image digest does not match {expected_digest}")

    return {
        'image_ref': image_ref,
        'image_id': image_id,
        'source_sha': labels.get('centrochange.source', ''),
        'labels': labels
    }


def deploy(candidate_image, expected_digest=None, expected_source_sha=None, allow_superseded=False):
    raise RuntimeError(DISABLED_DEPLOY)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', dest='candidate_image', help='Local candidate image ref')
    parser.add_argument('--expected-digest', help='Full expected Docker image ID or repository digest')
    parser.add_argument('--expected-source-sha', help='Full expected centrochange.source revision')
    parser.add_argument('--allow-superseded', action='store_true', help='Allow inspection of a retired image')
    parser.add_argument('--verify-only', action='store_true', help='Inspect local image metadata')
    args = parser.parse_args()
    if not args.verify_only:
        parser.exit(1, DISABLED_DEPLOY + '\n')
    if not args.candidate_image or not args.expected_digest or not args.expected_source_sha:
        parser.error('--verify-only requires --image, --expected-digest and --expected-source-sha')
    verified = verify_candidate_image(args.candidate_image, args.expected_digest, args.expected_source_sha,
                                      args.allow_superseded)
    print(json.dumps({key: verified[key] for key in ('image_ref', 'image_id', 'source_sha')}))


if __name__ == '__main__':
    main()
