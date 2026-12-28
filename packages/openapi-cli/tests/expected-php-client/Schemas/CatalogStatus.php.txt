<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas;

use Padosoft\OpenApi\Data\Data;

final readonly class CatalogStatus implements Data
{
    public function __construct(
        public int $books,
        public ?string $caller,
    ) {}
}
