<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books\ImportBooks;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\Missing;

final readonly class ImportBooksBody implements Data
{
    public function __construct(
        public string $url,
        public string|Missing $format = Missing::Value,
    ) {}
}
